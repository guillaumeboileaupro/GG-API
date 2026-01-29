import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Res,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { StreamableFile } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { RawDevelopService } from './raw-develop.service';
import { RawDevelopSettingsDto } from './dto/raw-settings.dto';
import { RawRenderDto } from './dto/raw-render.dto';
import { RawExportDto } from './dto/raw-export.dto';

@ApiTags('photos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('photos')
export class RawDevelopController {
  constructor(private readonly rawService: RawDevelopService) {}

  @Get(':id/raw/settings')
  async getSettings(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string
  ) {
    return this.rawService.getSettings(user.userId, id);
  }

  @Put(':id/raw/settings')
  async saveSettings(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: RawDevelopSettingsDto
  ) {
    return this.rawService.saveSettings(user.userId, id, body);
  }

  @Post(':id/raw/render')
  async render(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: RawRenderDto,
    @Res({ passthrough: true }) res: Response
  ) {
    const { stream, fallback } = await this.rawService.renderPreview(user.userId, id, body);
    res.setHeader('Content-Type', fallback ? 'application/octet-stream' : 'image/jpeg');
    if (fallback) res.setHeader('X-Raw-Render', 'fallback');
    return new StreamableFile(stream);
  }

  @Post(':id/raw/export')
  async exportJpeg(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: RawExportDto,
    @Res({ passthrough: true }) res: Response
  ) {
    const { stream, fallback } = await this.rawService.exportJpeg(user.userId, id, body);
    res.setHeader('Content-Type', fallback ? 'application/octet-stream' : 'image/jpeg');
    res.setHeader('Content-Disposition', `attachment; filename="raw-${id}.jpg"`);
    if (fallback) res.setHeader('X-Raw-Render', 'fallback');
    return new StreamableFile(stream);
  }

  @Post(':id/raw/apply-preset/:presetId')
  async applyPreset(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Param('presetId') presetId: string
  ) {
    return this.rawService.applyPreset(user.userId, id, presetId);
  }
}
