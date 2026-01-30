import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { PatchSettingsDto } from './dto/settings.dto';
import { SettingsService } from './settings.service';

@ApiTags('settings')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  async getSettings(@CurrentUser() user: { userId: string }) {
    const doc = await this.settingsService.getOrCreateDefaults(user.userId);
    return doc;
  }

  @Patch()
  async patchSettings(@CurrentUser() user: { userId: string }, @Body() body: PatchSettingsDto) {
    return this.settingsService.patchSettings(user.userId, body);
  }
}
