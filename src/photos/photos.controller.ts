import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FilesInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { randomUUID } from 'crypto';
import { extname } from 'path';
import { existsSync, mkdirSync } from 'fs';
import { Response } from 'express';
import type { PaginatedResponseDto, PhotoDto, PhotoScanResultDto } from 'personal-cloud-shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { resolveStorageDir } from '../common/storage-path';
import { resolveStorageVolume } from '../common/storage-volumes';
import { CreatePhotoDto } from './dto/create-photo.dto';
import { AnalyzePhotoAiDto, PhotoAiSearchQueryDto } from './dto/photo-ai.dto';
import { PhotoTimelineQueryDto } from './dto/photo-timeline.dto';
import { UpdatePhotoDto } from './dto/update-photo.dto';
import { PhotoAiAnalyzeResponse, PhotoAiSearchResponse, PhotosService } from './photos.service';
import { RAW_EXTENSIONS } from './raw-develop.constants';

type VolumeRequest = {
  body?: { volumeId?: string };
  query?: { volumeId?: string | string[] };
};

const resolveVolumeFromRequest = (req: VolumeRequest) => {
  const raw = req.body?.volumeId ?? req.query?.volumeId;
  const volumeId = Array.isArray(raw) ? raw[0] : raw;
  return resolveStorageVolume(typeof volumeId === 'string' ? volumeId : undefined);
};

const ACCEPTED_UPLOAD_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'bmp',
  'tif',
  'tiff',
  'heic',
  'heif',
  'avif',
  ...RAW_EXTENSIONS
]);

@ApiTags('photos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('photos')
export class PhotosController {
  constructor(
    private readonly photosService: PhotosService
  ) {}

  @Post()
  async create(
    @CurrentUser() user: { userId: string },
    @Body() body: CreatePhotoDto
  ): Promise<PhotoDto> {
    return this.photosService.create(user.userId, body);
  }

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', nullable: true },
        volumeId: { type: 'string', nullable: true },
        files: { type: 'array', items: { type: 'string', format: 'binary' } }
      }
    }
  })
  @UseInterceptors(
    FilesInterceptor('files', 20, {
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
      }),
      fileFilter: (req, file, cb) => {
        if (file.mimetype?.startsWith('image/') && file.mimetype !== 'image/svg+xml') {
          cb(null, true);
          return;
        }
        const extension = extname(file.originalname || '').toLowerCase().replace('.', '');
        if (extension && ACCEPTED_UPLOAD_EXTENSIONS.has(extension)) {
          cb(null, true);
          return;
        }
        cb(new BadRequestException('Invalid file type') as unknown as Error, false);
      },
      limits: { fileSize: 20 * 1024 * 1024 }
    })
  )
  async upload(
    @CurrentUser() user: { userId: string },
    @UploadedFiles() files: Express.Multer.File[],
    @Body() body: { folderId?: string; volumeId?: string },
    @Query('volumeId') queryVolumeId?: string
  ): Promise<{ uploaded: PhotoDto[] }> {
    if (!files || !files.length) {
      throw new BadRequestException('Files are required');
    }
    const volume = resolveStorageVolume(body.volumeId ?? queryVolumeId);
    const uploaded = await Promise.all(
      files.map((file) => this.photosService.uploadFromFile(user.userId, file, body.folderId, volume.id))
    );
    return { uploaded };
  }

  @Get('timeline')
  async timeline(
    @CurrentUser() user: { userId: string },
    @Query() query: PhotoTimelineQueryDto
  ): Promise<PaginatedResponseDto<PhotoDto>> {
    return this.photosService.timeline(user.userId, query);
  }

  @Post('scan')
  async scanDisks(
    @CurrentUser() user: { userId: string },
    @Body() body?: { volumeId?: string }
  ): Promise<PhotoScanResultDto> {
    return this.photosService.scanDisks(user.userId, body?.volumeId);
  }

  @Post(':id/ai/analyze')
  async analyzePhotoAi(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: AnalyzePhotoAiDto
  ): Promise<PhotoAiAnalyzeResponse> {
    return this.photosService.analyzePhotoAi(user.userId, id, body?.keywords ?? []);
  }

  @Get('ai/search')
  async searchByAiKeywords(
    @CurrentUser() user: { userId: string },
    @Query() query: PhotoAiSearchQueryDto
  ): Promise<PhotoAiSearchResponse> {
    return this.photosService.searchByAiKeywords(user.userId, query.keywords, query.limit);
  }

  @Get(':id')
  async getMetadata(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string
  ): Promise<PhotoDto> {
    return this.photosService.getMetadata(user.userId, id);
  }

  @Patch(':id')
  async updateMetadata(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdatePhotoDto
  ): Promise<PhotoDto> {
    return this.photosService.updateMetadata(user.userId, id, body);
  }

  @Get(':id/file')
  async getFile(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const { stream, mimeType } = await this.photosService.getOriginalStream(user.userId, id);
    res.setHeader('Content-Type', mimeType);
    return new StreamableFile(stream);
  }

  @Get(':id/download')
  async downloadFile(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const { stream, mimeType } = await this.photosService.getOriginalStream(user.userId, id);
    res.setHeader('Content-Type', mimeType);
    return new StreamableFile(stream);
  }

  @Get(':id/thumbnail')
  async getThumbnail(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const stream = await this.photosService.getThumbnailStream(user.userId, id);
    res.setHeader('Content-Type', 'image/jpeg');
    return new StreamableFile(stream);
  }

  @Delete(':id')
  async delete(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string
  ): Promise<void> {
    await this.photosService.softDelete(user.userId, id);
  }

  // Sharing handled via /shares
}
