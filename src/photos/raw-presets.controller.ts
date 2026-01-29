import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CreateRawPresetDto } from './dto/raw-preset.dto';
import { RawDevelopService } from './raw-develop.service';

@ApiTags('raw')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('raw/presets')
export class RawPresetsController {
  constructor(private readonly rawService: RawDevelopService) {}

  @Get()
  async list(@CurrentUser() user: { userId: string }) {
    return this.rawService.listPresets(user.userId);
  }

  @Post()
  async create(
    @CurrentUser() user: { userId: string },
    @Body() body: CreateRawPresetDto
  ) {
    return this.rawService.createPreset(user.userId, body);
  }

  @Delete(':presetId')
  async remove(
    @CurrentUser() user: { userId: string },
    @Param('presetId') presetId: string
  ) {
    await this.rawService.deletePreset(user.userId, presetId);
  }
}
