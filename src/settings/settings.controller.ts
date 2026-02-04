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
<<<<<<< main
=======

  @Get('doctor')
  async runDoctor(@CurrentUser() _user: { userId: string; role: string }) {
    const script = resolveDoctorScript();
    if (!script) {
      return {
        ok: false,
        exitCode: 127,
        durationMs: 0,
        output: 'doctor.sh not found'
      };
    }
    const start = Date.now();
    const cwd = resolve(dirname(script), '../..');
    try {
      const { stdout, stderr } = await execFileAsync('bash', [script], {
        cwd,
        timeout: 90_000,
        maxBuffer: 5 * 1024 * 1024
      });
      const output = stripAnsi(`${stdout ?? ''}\n${stderr ?? ''}`.trim());
      return { ok: true, exitCode: 0, durationMs: Date.now() - start, output };
    } catch (error: unknown) {
      const err = error as { stdout?: string; stderr?: string; code?: number; message?: string };
      const output = stripAnsi(`${err.stdout ?? ''}\n${err.stderr ?? err.message ?? ''}`.trim());
      return {
        ok: false,
        exitCode: typeof err.code === 'number' ? err.code : 1,
        durationMs: Date.now() - start,
        output
      };
    }
  }
>>>>>>> local
}
