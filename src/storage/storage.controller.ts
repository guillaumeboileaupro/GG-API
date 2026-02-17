import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Put,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFiles,
  UseFilters,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { createReadStream, promises as fs } from 'fs';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { appConfig } from '../common/config';
import { cleanupUploadedTempFiles } from '../common/upload-temp';
import { getStorageUsage } from '../common/storage-usage';
import { getStorageVolumeById, getStorageVolumes } from '../common/storage-volumes';
import { AclRulesService } from '../admin/acl-rules.service';
import { MulterExceptionFilter } from '../files/filters/multer-exception.filter';
import { StorageService } from './storage.service';

type StorageVolumeDto = {
  id: string;
  label: string;
  isDefault: boolean;
  storageType: 'nas' | 'ftp' | 'local';
};

type StorageDiskDto = {
  diskId: string;
  label: string;
  type: 'nas' | 'local';
  capacity?: number;
  free?: number;
};

type StorageTreeQuery = {
  diskId?: string;
  volumeId?: string;
  path?: string;
};

type StorageEnsureTargetDto = {
  diskId?: string;
  volumeId?: string;
  path?: string;
  type?: 'file' | 'folder';
};

type StorageCreateFolderDto = {
  diskId?: string;
  volumeId?: string;
  parentPath?: string;
  name?: string;
  path?: string;
};

type StorageUploadDto = {
  diskId?: string;
  volumeId?: string;
  path?: string;
};

type StorageDeleteDto = {
  diskId?: string;
  volumeId?: string;
  path?: string;
};

type StorageMoveDto = {
  diskId?: string;
  volumeId?: string;
  from?: string;
  to?: string;
};

@ApiTags('storage')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('storage')
export class StorageController {
  constructor(
    private readonly storageService: StorageService,
    private readonly aclRules: AclRulesService
  ) {}

  private resolveVolumeId(diskId?: string | null, volumeId?: string | null): string {
    const resolved = String(diskId ?? volumeId ?? '').trim();
    if (!resolved) {
      throw new BadRequestException('diskId is required');
    }
    return resolved;
  }

  private async assertAccess(
    user: { userId: string; role: string },
    volumeId: string,
    permission: 'read' | 'write'
  ) {
    const volume = getStorageVolumeById(volumeId);
    if (!volume) {
      throw new BadRequestException('Invalid volume');
    }
    const allowed = await this.aclRules.canAccess(
      { userId: user.userId, role: user.role },
      volume.storageType,
      volume.storageType === 'local' ? null : volume.id,
      permission
    );
    if (!allowed) {
      throw new ForbiddenException('Access denied');
    }
    return volume;
  }

  @Get('volumes')
  async listVolumes(@CurrentUser() user: { userId: string; role: string }): Promise<{ items: StorageVolumeDto[] }> {
    const volumes = getStorageVolumes().map((volume) => ({
      id: volume.id,
      label: volume.label,
      isDefault: volume.isDefault,
      storageType: volume.storageType
    }));
    const items: StorageVolumeDto[] = [];
    for (const volume of volumes) {
      const allowed = await this.aclRules.canAccess(
        user,
        volume.storageType,
        volume.storageType === 'local' ? null : volume.id,
        'read'
      );
      if (allowed) {
        items.push(volume);
      }
    }
    return { items };
  }

  @Get('disks')
  async listDisks(@CurrentUser() user: { userId: string; role: string }): Promise<StorageDiskDto[]> {
    const volumes = getStorageVolumes();
    const items: StorageDiskDto[] = [];
    for (const volume of volumes) {
      const allowed = await this.aclRules.canAccess(
        user,
        volume.storageType,
        volume.storageType === 'local' ? null : volume.id,
        'read'
      );
      if (!allowed) continue;
      const usage = await getStorageUsage(volume.mountPath);
      items.push({
        diskId: volume.id,
        label: volume.label,
        type: volume.storageType === 'local' ? 'local' : 'nas',
        capacity: usage?.totalGb,
        free: usage?.availableGb
      });
    }
    return items;
  }

  @Get('tree')
  async listTree(
    @CurrentUser() user: { userId: string; role: string },
    @Query() query: StorageTreeQuery
  ) {
    const volumeId = this.resolveVolumeId(query.diskId, query.volumeId);
    await this.assertAccess(user, volumeId, 'read');

    const items = await this.storageService.listEntries(user.userId, volumeId, query.path);
    return { diskId: volumeId, path: query.path || '', items };
  }

  @Get('download')
  async download(
    @CurrentUser() user: { userId: string; role: string },
    @Query('diskId') diskId: string,
    @Query('volumeId') volumeId: string,
    @Query('path') path: string,
    @Res({ passthrough: true }) res: Response
  ) {
    return this.streamFile(user, this.resolveVolumeId(diskId, volumeId), path, true, res);
  }

  @Get('file')
  async openFile(
    @CurrentUser() user: { userId: string; role: string },
    @Query('diskId') diskId: string,
    @Query('volumeId') volumeId: string,
    @Query('path') path: string,
    @Query('download') download: string | undefined,
    @Res({ passthrough: true }) res: Response
  ) {
    return this.streamFile(user, this.resolveVolumeId(diskId, volumeId), path, Boolean(download), res);
  }

  @Post('folders')
  async createFolder(
    @CurrentUser() user: { userId: string; role: string },
    @Body() body: StorageCreateFolderDto
  ) {
    const volumeId = this.resolveVolumeId(body?.diskId, body?.volumeId);
    await this.assertAccess(user, volumeId, 'write');

    if (body?.name) {
      return this.storageService.createFolder(user.userId, volumeId, body.parentPath || '', body.name);
    }
    if (body?.path) {
      return this.storageService.createFolderAtPath(user.userId, volumeId, body.path);
    }

    throw new BadRequestException('name is required');
  }

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        diskId: { type: 'string' },
        path: { type: 'string', nullable: true },
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' }
        }
      },
      required: ['diskId', 'files']
    }
  })
  @UseFilters(MulterExceptionFilter)
  @UseInterceptors(
    AnyFilesInterceptor({
      dest: appConfig.uploadTmpDir,
      limits: {
        fileSize: appConfig.filesMaxUploadBytes,
        files: 100
      }
    })
  )
  async upload(
    @CurrentUser() user: { userId: string; role: string },
    @UploadedFiles() files: Express.Multer.File[],
    @Body() body: StorageUploadDto
  ) {
    const volumeId = this.resolveVolumeId(body?.diskId, body?.volumeId);
    await this.assertAccess(user, volumeId, 'write');

    if (!files?.length) {
      throw new BadRequestException('files are required');
    }
    try {
      const uploaded = await this.storageService.uploadFiles(user.userId, volumeId, body.path || '', files);
      return { ok: true, uploaded };
    } finally {
      await cleanupUploadedTempFiles(files);
    }
  }

  @Delete('item')
  async deleteItem(
    @CurrentUser() user: { userId: string; role: string },
    @Body() body: StorageDeleteDto
  ) {
    const volumeId = this.resolveVolumeId(body?.diskId, body?.volumeId);
    await this.assertAccess(user, volumeId, 'write');

    if (!body?.path) {
      throw new BadRequestException('path is required');
    }

    return this.storageService.deleteItem(user.userId, volumeId, body.path);
  }

  @Patch('move')
  async moveItem(
    @CurrentUser() user: { userId: string; role: string },
    @Body() body: StorageMoveDto
  ) {
    return this.executeMove(user, body);
  }

  @Put('move')
  async putMoveItem(
    @CurrentUser() user: { userId: string; role: string },
    @Body() body: StorageMoveDto
  ) {
    return this.executeMove(user, body);
  }

  @Patch('rename')
  async renameItem(
    @CurrentUser() user: { userId: string; role: string },
    @Body() body: StorageMoveDto
  ) {
    return this.executeMove(user, body);
  }

  private async executeMove(
    user: { userId: string; role: string },
    body: StorageMoveDto
  ) {
    const volumeId = this.resolveVolumeId(body?.diskId, body?.volumeId);
    await this.assertAccess(user, volumeId, 'write');

    if (!body?.from || !body?.to) {
      throw new BadRequestException('from and to are required');
    }

    return this.storageService.moveItem(user.userId, volumeId, body.from, body.to);
  }

  @Post('ensure-target')
  async ensureTarget(
    @CurrentUser() user: { userId: string; role: string },
    @Body() body: StorageEnsureTargetDto
  ) {
    const volumeId = this.resolveVolumeId(body?.diskId, body?.volumeId);

    if (!body?.path || !body?.type) {
      throw new BadRequestException('path and type are required');
    }
    if (body.type !== 'file' && body.type !== 'folder') {
      throw new BadRequestException('type must be file or folder');
    }

    await this.assertAccess(user, volumeId, 'read');
    return this.storageService.ensureTarget(user.userId, volumeId, body.path, body.type);
  }

  private async streamFile(
    user: { userId: string; role: string },
    volumeId: string,
    path: string,
    forceDownload: boolean,
    res: Response
  ) {
    if (!path) {
      throw new BadRequestException('path is required');
    }

    await this.assertAccess(user, volumeId, 'read');
    const file = await this.storageService.openFile(user.userId, volumeId, path);
    await fs.access(file.fullPath);

    const disposition = forceDownload ? 'attachment' : 'inline';
    const safeFilename = sanitizeContentDispositionFilename(file.filename);
    const encodedFilename = encodeURIComponent(file.filename || 'download');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${safeFilename}"; filename*=UTF-8''${encodedFilename}`
    );

    return new StreamableFile(createReadStream(file.fullPath));
  }
}

const sanitizeContentDispositionFilename = (name: string): string =>
  (name || 'download')
    .replace(/[\r\n"]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '_')
    .trim() || 'download';
