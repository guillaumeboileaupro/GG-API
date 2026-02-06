import { Body, Controller, Get, Patch, UseGuards, ForbiddenException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { dirname, resolve } from 'path';
import { promisify } from 'util';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { PatchSettingsDto } from './dto/settings.dto';
import { SettingsService } from './settings.service';

const execFileAsync = promisify(execFile);

const stripAnsi = (value: string) => value.replace(/\x1B\[[0-9;]*m/g, '');

const resolveDoctorScript = (): string | null => {
  const candidates = [
    resolve(process.cwd(), 'scripts', 'docker', 'doctor.sh'),
    resolve(process.cwd(), '..', 'scripts', 'docker', 'doctor.sh'),
    resolve(process.cwd(), '..', '..', 'scripts', 'docker', 'doctor.sh')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
};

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

  @Get('doctor')
  async runDoctor(@CurrentUser() user: { userId: string; role: string }) {
    if (user.role !== 'admin') {
      throw new ForbiddenException('Admin only');
    }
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
}
