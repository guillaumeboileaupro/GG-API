import { BadRequestException, Body, Controller, Get, Param, Post, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { createReadStream, promises as fs } from 'fs';
import { StreamableFile } from '@nestjs/common';
import { appConfig } from '../common/config';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CreateShareDto } from './dto/create-share.dto';
import { SharesService } from './shares.service';

@ApiTags('shares')
@Controller('shares')
export class SharesController {
  constructor(private readonly sharesService: SharesService) {}

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async create(
    @CurrentUser() user: { userId: string },
    @Body() body: CreateShareDto
  ) {
    const targetType = body.targetType || body.resourceType;
    const targetId = body.targetId || body.resourceId;
    if (!targetType || !targetId) {
      throw new BadRequestException('targetType/targetId required');
    }
    return this.sharesService.createShare(user.userId, targetType, targetId, body.isPublic ?? true);
  }

  @Get(':token')
  async resolve(@Param('token') token: string) {
    return this.sharesService.resolvePublicShare(token);
  }

  @Get(':token/file')
  async file(@Param('token') token: string, @Res({ passthrough: true }) res: Response) {
    const { filePath, mimeType } = await this.sharesService.getSharedFile(token);
    const fullPath = `${appConfig.storageBasePath}/${filePath}`;
    await fs.access(fullPath);
    res.setHeader('Content-Type', mimeType);
    return new StreamableFile(createReadStream(fullPath));
  }
}
