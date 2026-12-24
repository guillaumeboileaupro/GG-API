import { Controller, Get, Param, Res } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { createReadStream, promises as fs } from 'fs';
import { StreamableFile } from '@nestjs/common';
import { resolveStoragePath } from '../common/storage-path';
import { Public } from '../common/public.decorator';
import { SharesService } from './shares.service';

@ApiTags('shares')
@Controller('s')
@Public()
@ApiParam({ name: 'token', description: 'Opaque public share token, no auth required.' })
export class PublicSharesController {
  constructor(private readonly sharesService: SharesService) {}

  @Get(':token')
  @ApiOperation({ summary: 'Resolve a public share token', description: 'Returns metadata for the shared resource (file, folder or album) without exposing internal owner data.' })
  @ApiResponse({ status: 200, description: 'Share metadata.' })
  @ApiResponse({ status: 404, description: 'Token unknown, expired, or revoked.' })
  async resolve(@Param('token') token: string) {
    return this.sharesService.resolvePublicShare(token);
  }

  @Get(':token/download')
  @ApiOperation({ summary: 'Download the shared file', description: 'Streams the file behind a valid share token as an attachment.' })
  @ApiResponse({ status: 200, description: 'File stream.' })
  @ApiResponse({ status: 404, description: 'Token unknown/expired or file missing on disk.' })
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
  @ApiOperation({ summary: 'View the shared image inline', description: 'Streams the shared image for inline display (e.g. <img> src) rather than as an attachment.' })
  @ApiResponse({ status: 200, description: 'Image stream.' })
  @ApiResponse({ status: 404, description: 'Token unknown/expired or file missing on disk.' })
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
  @ApiOperation({ summary: 'View one image from a shared album', description: 'Streams a single image belonging to the album behind the share token.' })
  @ApiParam({ name: 'imageId', description: 'Id of the image within the shared album.' })
  @ApiResponse({ status: 200, description: 'Image stream.' })
  @ApiResponse({ status: 404, description: 'Token/image unknown or expired, or file missing on disk.' })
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
  @ApiOperation({ summary: 'View a thumbnail from a shared album', description: 'Streams a JPEG thumbnail for one image in the shared album, used for grid previews.' })
  @ApiParam({ name: 'imageId', description: 'Id of the image within the shared album.' })
  @ApiResponse({ status: 200, description: 'JPEG thumbnail stream.' })
  @ApiResponse({ status: 404, description: 'Token/image unknown or expired.' })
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
