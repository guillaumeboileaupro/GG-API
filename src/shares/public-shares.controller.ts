import { Controller, Get, Param, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { createReadStream, promises as fs } from 'fs';
import { StreamableFile } from '@nestjs/common';
import { appConfig } from '../common/config';
import { SharesService } from './shares.service';

@ApiTags('shares')
@Controller('public/shares')
export class PublicSharesController {
  constructor(private readonly sharesService: SharesService) {}

  @Get(':token')
  async resolve(@Param('token') token: string) {
    return this.sharesService.resolvePublicShare(token);
  }

  @Get(':token/asset/:assetId/preview')
  async preview(
    @Param('token') token: string,
    @Param('assetId') assetId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const { filePath, mimeType } = await this.sharesService.getSharedAssetFile(token, assetId, 'preview');
    const fullPath = `${appConfig.storageBasePath}/${filePath}`;
    await fs.access(fullPath);
    res.setHeader('Content-Type', mimeType);
    return new StreamableFile(createReadStream(fullPath));
  }

  @Get(':token/asset/:assetId/download')
  async download(
    @Param('token') token: string,
    @Param('assetId') assetId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const { filePath, mimeType } = await this.sharesService.getSharedAssetFile(token, assetId, 'download');
    const fullPath = `${appConfig.storageBasePath}/${filePath}`;
    await fs.access(fullPath);
    res.setHeader('Content-Type', mimeType);
    return new StreamableFile(createReadStream(fullPath));
  }

  @Get(':token/note-page.md')
  async downloadNote(@Param('token') token: string, @Res({ passthrough: true }) res: Response) {
    const markdown = await this.sharesService.getNotePageMarkdown(token);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    return markdown;
  }
}
