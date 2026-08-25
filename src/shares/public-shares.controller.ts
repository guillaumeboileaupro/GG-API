import { Controller, Get, Param, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { createReadStream, promises as fs } from 'fs';
import { StreamableFile } from '@nestjs/common';
import { resolveStoragePath } from '../common/storage-path';
import { Public } from '../common/public.decorator';
import { SharesService } from './shares.service';

@ApiTags('shares')
@Controller('s')
@Public()
export class PublicSharesController {
  constructor(private readonly sharesService: SharesService) {}

  @Get(':token')
  async resolve(@Param('token') token: string) {
    return this.sharesService.resolvePublicShare(token);
  }

  @Get(':token/download')
  async download(
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const { file, filename } = await this.sharesService.getSharedFileDownload(token);
    const fullPath = resolveStoragePath(file.storageKey, file.volumeId);
    await fs.access(fullPath);
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    const safeFilename = sanitizeContentDispositionFilename(filename);
    const encodedFilename = encodeURIComponent(filename || 'download');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodedFilename}`
    );
    return new StreamableFile(createReadStream(fullPath));
  }

  @Get(':token/image')
  async image(
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const { file } = await this.sharesService.getSharedImage(token);
    const fullPath = resolveStoragePath(file.storageKey, file.volumeId);
    await fs.access(fullPath);
    res.setHeader('Content-Type', file.mimeType || 'image/*');
    return new StreamableFile(createReadStream(fullPath));
  }

  @Get(':token/album/:imageId/image')
  async albumImage(
    @Param('token') token: string,
    @Param('imageId') imageId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const { file } = await this.sharesService.getSharedAlbumImage(token, imageId);
    const fullPath = resolveStoragePath(file.storageKey, file.volumeId);
    await fs.access(fullPath);
    res.setHeader('Content-Type', file.mimeType || 'image/*');
    return new StreamableFile(createReadStream(fullPath));
  }

  @Get(':token/album/:imageId/thumbnail')
  async albumThumbnail(
    @Param('token') token: string,
    @Param('imageId') imageId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const stream = await this.sharesService.getSharedAlbumThumbnailStream(token, imageId);
    res.setHeader('Content-Type', 'image/jpeg');
    return new StreamableFile(stream);
  }
}

const sanitizeContentDispositionFilename = (name: string): string =>
  (name || 'download')
    .replace(/[\r\n"]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '_')
    .trim() || 'download';
