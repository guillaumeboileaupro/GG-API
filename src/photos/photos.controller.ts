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
import type { PaginatedResponseDto, PhotoDto } from 'personal-cloud-shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { appConfig } from '../common/config';
import { CreatePhotoDto } from './dto/create-photo.dto';
import { PhotoTimelineQueryDto } from './dto/photo-timeline.dto';
import { PhotoShareDto } from './dto/photo-share.dto';
import { UpdatePhotoDto } from './dto/update-photo.dto';
import { PhotosService } from './photos.service';
import { SharesService } from '../shares/shares.service';

@ApiTags('photos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('photos')
export class PhotosController {
  constructor(
    private readonly photosService: PhotosService,
    private readonly sharesService: SharesService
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
        files: { type: 'array', items: { type: 'string', format: 'binary' } }
      }
    }
  })
  @UseInterceptors(
    FilesInterceptor('files', 20, {
      storage: diskStorage({
        destination: (req, file, cb) => {
          const basePath = `${appConfig.storageBasePath}/files`;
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
        if (file.mimetype?.startsWith('image/')) {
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
    @Body() body: { folderId?: string }
  ): Promise<{ uploaded: PhotoDto[] }> {
    if (!files || !files.length) {
      throw new BadRequestException('Files are required');
    }
    const uploaded = await Promise.all(
      files.map((file) => this.photosService.uploadFromFile(user.userId, file, body.folderId))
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

  @Post(':id/share')
  async sharePhoto(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: PhotoShareDto
  ) {
    const photo = await this.photosService.findOwned(user.userId, id);
    return this.sharesService.createShare(user.userId, {
      targetType: 'asset',
      targetId: photo.fileId.toString(),
      visibility: body.isPublic ? 'link' : 'private',
      allowDownload: body.isPublic,
      allowPreview: body.isPublic
    });
  }
}
