import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  BadRequestException
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { randomUUID } from 'crypto';
import { createReadStream, existsSync, mkdirSync, promises as fs } from 'fs';
import { FileItemDto } from 'personal-cloud-shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { resolveStorageDir } from '../common/storage-path';
import { getStorageVolumes, resolveStorageVolume } from '../common/storage-volumes';
import { getStorageUsage } from '../common/storage-usage';
import { DriveService } from './drive.service';
import { CreateFolderDto } from './dto/create-folder.dto';
import { UpdateFolderDto } from './dto/update-folder.dto';
import { UpdateFileDto } from './dto/update-file.dto';
import { DriveListQueryDto } from './dto/drive-list.dto';
import { Response } from 'express';
import { StreamableFile } from '@nestjs/common';

type VolumeRequest = {
  body?: { volumeId?: string };
  query?: { volumeId?: string | string[] };
};

type StorageVolumeDto = {
  id: string;
  label: string;
  isDefault: boolean;
  storageType: 'nas' | 'ftp' | 'local';
};

type StorageVolumeUsageDto = StorageVolumeDto & {
  mountPath: string;
  usedGb: number | null;
  totalGb: number | null;
  availableGb: number | null;
  percent: number | null;
};

const resolveVolumeFromRequest = (req: VolumeRequest) => {
  const raw = req.body?.volumeId ?? req.query?.volumeId;
  const volumeId = Array.isArray(raw) ? raw[0] : raw;
  return resolveStorageVolume(typeof volumeId === 'string' ? volumeId : undefined);
};

@ApiTags('drive')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('drive')
export class DriveController {
  constructor(private readonly driveService: DriveService) {}

  @Get('files')
  async listFiles(
    @CurrentUser() user: { userId: string },
    @Query() query: DriveListQueryDto
  ) {
    return this.driveService.listFiles(user.userId, {
      folderId: query.folderId,
      search: query.search,
      trashed: query.trashed,
      page: query.page,
      pageSize: query.pageSize
    });
  }

  @Get('volumes')
  async listVolumes(): Promise<{ items: StorageVolumeDto[] }> {
    const items = getStorageVolumes().map((volume) => ({
      id: volume.id,
      label: volume.label,
      isDefault: volume.isDefault,
      storageType: volume.storageType
    }));
    return { items };
  }

  @Get('volumes/usage')
  async listVolumesUsage(): Promise<{ items: StorageVolumeUsageDto[]; generatedAt: string }> {
    const volumes = getStorageVolumes();
    const items = await Promise.all(
      volumes.map(async (volume) => {
        const usage = await getStorageUsage(volume.mountPath);
        return {
          id: volume.id,
          label: volume.label,
          isDefault: volume.isDefault,
          storageType: volume.storageType,
          mountPath: volume.mountPath,
          usedGb: usage?.usedGb ?? null,
          totalGb: usage?.totalGb ?? null,
          availableGb: usage?.availableGb ?? null,
          percent: usage?.percent ?? null
        };
      })
    );
    return { items, generatedAt: new Date().toISOString() };
  }

  @Get('folders')
  async listFolders(
    @CurrentUser() user: { userId: string },
    @Query() query: DriveListQueryDto
  ) {
    return this.driveService.listFolders(user.userId, {
      parentId: query.parentId,
      search: query.search,
      trashed: query.trashed,
      page: query.page,
      pageSize: query.pageSize
    });
  }

  @Post('folders')
  async createFolder(
    @CurrentUser() user: { userId: string },
    @Body() body: CreateFolderDto
  ): Promise<FileItemDto> {
    return this.driveService.createFolder(user.userId, body.name, body.parentId);
  }

  @Patch('folders/:id')
  async updateFolder(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateFolderDto
  ): Promise<FileItemDto> {
    return this.driveService.updateFolder(user.userId, id, {
      name: body.name,
      parentId: body.parentId
    });
  }

  @Patch('files/:id')
  async updateFile(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateFileDto
  ): Promise<FileItemDto> {
    return this.driveService.updateFile(user.userId, id, {
      name: body.name,
      folderId: body.folderId ?? null
    });
  }

  @Patch('files/:id/volume')
  async moveFileToVolume(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: { volumeId?: string }
  ): Promise<FileItemDto> {
    if (!body?.volumeId) {
      throw new BadRequestException('volumeId is required');
    }
    return this.driveService.moveFileToVolume(user.userId, id, body.volumeId);
  }

  @Post('files')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', nullable: true },
        volumeId: { type: 'string', nullable: true },
        file: { type: 'string', format: 'binary' }
      }
    }
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (req, file, cb) => {
          const volume = resolveVolumeFromRequest(req as VolumeRequest);
          const basePath = resolveStorageDir('files', volume.id);
          if (!existsSync(basePath)) {
            mkdirSync(basePath, { recursive: true });
          }
          cb(null, basePath);
        },
        filename: (req, file, cb) => {
          const filename = `${randomUUID()}${extname(file.originalname)}`;
          cb(null, filename);
        }
      })
    })
  )
  async upload(
    @CurrentUser() user: { userId: string },
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { folderId?: string; volumeId?: string },
    @Query('volumeId') queryVolumeId?: string
  ): Promise<FileItemDto> {
    if (!file) {
      throw new BadRequestException('File is required');
    }

    const storageKey = `files/${file.filename}`;
    const volume = resolveStorageVolume(body.volumeId ?? queryVolumeId);

    return this.driveService.createFile(user.userId, {
      folderId: body.folderId,
      name: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
      storageKey,
      volumeId: volume.id
    });
  }

  @Get('files/:id/download')
  async download(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const file = await this.driveService.getDownload(user.userId, id);
    const resolved = await this.driveService.resolveReadableStoragePath(file.storageKey, file.volumeId);
    await fs.access(resolved.fullPath);
    res.setHeader('Content-Type', file.mimeType);
    return new StreamableFile(createReadStream(resolved.fullPath));
  }

  @Delete('files/:id')
  async deleteFile(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.driveService.softDelete(user.userId, id);
  }

  @Post('files/:id/restore')
  async restoreFile(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.driveService.restore(user.userId, id);
  }
}
