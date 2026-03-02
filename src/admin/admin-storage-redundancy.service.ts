import { BadRequestException, Injectable } from '@nestjs/common';
import { execFile } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const VOLUME_TOKEN_PATTERN = /^[A-Za-z0-9._-]+$/;
const OPERATION_TIMEOUT_MS = 4 * 60_000;
const OPERATION_BUFFER_BYTES = 8 * 1024 * 1024;

const stripAnsi = (value: string) => value.replace(/\x1B\[[0-9;]*m/g, '');

type ScriptRunResult = {
  ok: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
  command: string;
};

export type AdminStorageRedundancyStateDto = {
  timestamp: string;
  status: string;
  project: string;
  reason: string;
  minDisks: number;
  detectedVolumeCount: number;
  detectedVolumes: string[];
  primaryVolume: string;
  mirrorVolumes: string[];
};

type DetectionDataDto = {
  project: string;
  redundancyConfigEnabled: boolean;
  redundancyActive: boolean;
  redundancyReason: string;
  redundancyMinDisks: number;
  detectedVolumeCount: number;
  detectedVolumes: string[];
  hostDiskCount: number | null;
  hostDisks: string[];
};

export type AdminStorageRedundancyStatusDto = DetectionDataDto & {
  generatedAt: string;
  scriptAvailable: boolean;
  primaryVolume: string;
  mirrorVolumes: string[];
  lastSync: AdminStorageRedundancyStateDto | null;
  lastVerify: AdminStorageRedundancyStateDto | null;
  lastRepair: AdminStorageRedundancyStateDto | null;
  error?: string;
};

export type AdminStorageRedundancyActionResultDto = {
  ok: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
  command: string;
  ranAt: string;
  status: AdminStorageRedundancyStatusDto;
};

@Injectable()
export class AdminStorageRedundancyService {
  private readonly rootDir = this.resolveRootDir();
  private readonly detectScriptPath = resolve(this.rootDir, 'scripts/security/storage_disks_detect.sh');
  private readonly syncScriptPath = resolve(this.rootDir, 'scripts/security/storage_redundancy_sync.sh');
  private readonly verifyScriptPath = resolve(this.rootDir, 'scripts/security/storage_redundancy_verify.sh');
  private readonly repairScriptPath = resolve(this.rootDir, 'scripts/security/storage_redundancy_repair.sh');
  private readonly stateDir = resolve(this.rootDir, 'docs/security/storage-redundancy');

  async getStatus(): Promise<AdminStorageRedundancyStatusDto> {
    const detectResult = await this.readDetectionData();
    const lastSync = this.readStateFile('last-sync.env');
    const lastVerify = this.readStateFile('last-verify.env');
    const lastRepair = this.readStateFile('last-repair.env');
    const { primaryVolume, mirrorVolumes } = this.resolveLayout(lastSync, lastVerify, lastRepair);

    return {
      generatedAt: new Date().toISOString(),
      scriptAvailable: detectResult.scriptAvailable,
      project: detectResult.data.project,
      redundancyConfigEnabled: detectResult.data.redundancyConfigEnabled,
      redundancyActive: detectResult.data.redundancyActive,
      redundancyReason: detectResult.data.redundancyReason,
      redundancyMinDisks: detectResult.data.redundancyMinDisks,
      detectedVolumeCount: detectResult.data.detectedVolumeCount,
      detectedVolumes: detectResult.data.detectedVolumes,
      hostDiskCount: detectResult.data.hostDiskCount,
      hostDisks: detectResult.data.hostDisks,
      primaryVolume,
      mirrorVolumes,
      lastSync,
      lastVerify,
      lastRepair,
      error: detectResult.error
    };
  }

  async sync(): Promise<AdminStorageRedundancyActionResultDto> {
    return this.runAction(this.syncScriptPath);
  }

  async verify(): Promise<AdminStorageRedundancyActionResultDto> {
    return this.runAction(this.verifyScriptPath);
  }

  async repair(target: string, source?: string): Promise<AdminStorageRedundancyActionResultDto> {
    const sanitizedTarget = this.validateVolumeToken(target, 'target');
    const args = [sanitizedTarget];
    const sanitizedSource = (source || '').trim();
    if (sanitizedSource) {
      args.push(this.validateVolumeToken(sanitizedSource, 'source'));
    }
    return this.runAction(this.repairScriptPath, args);
  }

  private async runAction(scriptPath: string, args: string[] = []): Promise<AdminStorageRedundancyActionResultDto> {
    const runResult = await this.runScript(scriptPath, args);
    return {
      ok: runResult.ok,
      exitCode: runResult.exitCode,
      durationMs: runResult.durationMs,
      output: runResult.output,
      command: runResult.command,
      ranAt: new Date().toISOString(),
      status: await this.getStatus()
    };
  }

  private async readDetectionData(): Promise<{
    scriptAvailable: boolean;
    data: DetectionDataDto;
    error?: string;
  }> {
    const defaultData: DetectionDataDto = {
      project: '',
      redundancyConfigEnabled: false,
      redundancyActive: false,
      redundancyReason: 'unavailable',
      redundancyMinDisks: 2,
      detectedVolumeCount: 0,
      detectedVolumes: [],
      hostDiskCount: null,
      hostDisks: []
    };

    if (!existsSync(this.detectScriptPath)) {
      return {
        scriptAvailable: false,
        data: defaultData,
        error: `Script not found: ${this.detectScriptPath}`
      };
    }

    const result = await this.runScript(this.detectScriptPath);
    const parsed = this.parseKeyValueOutput(result.output);
    return {
      scriptAvailable: true,
      data: {
        project: parsed.project || '',
        redundancyConfigEnabled: this.toBool(parsed.redundancy_config_enabled),
        redundancyActive: this.toBool(parsed.redundancy_active),
        redundancyReason: parsed.redundancy_reason || 'unknown',
        redundancyMinDisks: this.toNumber(parsed.redundancy_min_disks, 2),
        detectedVolumeCount: this.toNumber(parsed.detected_volume_count, 0),
        detectedVolumes: this.toCsvList(parsed.detected_volumes),
        hostDiskCount: this.toNullableNumber(parsed.host_disk_count),
        hostDisks: this.toCsvList(parsed.host_disks)
      },
      error: result.ok ? undefined : result.output || `Script failed: ${this.detectScriptPath}`
    };
  }

  private async runScript(scriptPath: string, args: string[] = []): Promise<ScriptRunResult> {
    const command = ['bash', scriptPath, ...args].join(' ');
    if (!existsSync(scriptPath)) {
      return {
        ok: false,
        exitCode: 127,
        durationMs: 0,
        output: `Script not found: ${scriptPath}`,
        command
      };
    }

    const startedAt = Date.now();
    try {
      const { stdout, stderr } = await execFileAsync('bash', [scriptPath, ...args], {
        cwd: this.rootDir,
        timeout: OPERATION_TIMEOUT_MS,
        maxBuffer: OPERATION_BUFFER_BYTES
      });
      return {
        ok: true,
        exitCode: 0,
        durationMs: Date.now() - startedAt,
        output: stripAnsi(`${stdout || ''}\n${stderr || ''}`.trim()),
        command
      };
    } catch (error: unknown) {
      const err = error as { stdout?: string; stderr?: string; code?: number | string; message?: string };
      const exitCode = typeof err.code === 'number' ? err.code : 1;
      return {
        ok: false,
        exitCode,
        durationMs: Date.now() - startedAt,
        output: stripAnsi(`${err.stdout || ''}\n${err.stderr || err.message || ''}`.trim()),
        command
      };
    }
  }

  private readStateFile(filename: string): AdminStorageRedundancyStateDto | null {
    const filePath = resolve(this.stateDir, filename);
    if (!existsSync(filePath)) {
      return null;
    }
    const raw = readFileSync(filePath, 'utf8');
    const parsed = this.parseKeyValueOutput(raw);
    return {
      timestamp: parsed.timestamp || '',
      status: parsed.status || '',
      project: parsed.project || '',
      reason: parsed.reason || '',
      minDisks: this.toNumber(parsed.min_disks, 2),
      detectedVolumeCount: this.toNumber(parsed.detected_volume_count, 0),
      detectedVolumes: this.toCsvList(parsed.detected_volumes),
      primaryVolume: parsed.primary || '',
      mirrorVolumes: this.toCsvList(parsed.mirrors)
    };
  }

  private parseKeyValueOutput(content: string): Record<string, string> {
    const entries: Record<string, string> = {};
    const lines = (content || '').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.includes('=')) {
        continue;
      }
      const separatorIndex = trimmed.indexOf('=');
      const key = trimmed.slice(0, separatorIndex).trim();
      const value = trimmed.slice(separatorIndex + 1).trim();
      if (key) {
        entries[key] = value;
      }
    }
    return entries;
  }

  private resolveLayout(
    lastSync: AdminStorageRedundancyStateDto | null,
    lastVerify: AdminStorageRedundancyStateDto | null,
    lastRepair: AdminStorageRedundancyStateDto | null
  ): { primaryVolume: string; mirrorVolumes: string[] } {
    const latest = [lastSync, lastVerify, lastRepair]
      .filter((item): item is AdminStorageRedundancyStateDto => item !== null)
      .sort((a, b) => this.toSortableTs(b.timestamp) - this.toSortableTs(a.timestamp))[0];
    return {
      primaryVolume: latest?.primaryVolume || '',
      mirrorVolumes: latest?.mirrorVolumes || []
    };
  }

  private toSortableTs(value: string): number {
    const ts = Date.parse(value);
    return Number.isFinite(ts) ? ts : 0;
  }

  private toBool(value: string | undefined): boolean {
    const normalized = (value || '').trim().toLowerCase();
    return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
  }

  private toNumber(value: string | undefined, fallback: number): number {
    const parsed = Number.parseInt((value || '').trim(), 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private toNullableNumber(value: string | undefined): number | null {
    const parsed = Number.parseInt((value || '').trim(), 10);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private toCsvList(value: string | undefined): string[] {
    return (value || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private validateVolumeToken(value: string, fieldName: string): string {
    const normalized = (value || '').trim();
    if (!normalized) {
      throw new BadRequestException(`'${fieldName}' is required`);
    }
    if (!VOLUME_TOKEN_PATTERN.test(normalized)) {
      throw new BadRequestException(`'${fieldName}' has an invalid format`);
    }
    return normalized;
  }

  private resolveRootDir(): string {
    const candidates = [process.cwd(), resolve(process.cwd(), '..'), resolve(process.cwd(), '..', '..')];
    for (const candidate of candidates) {
      if (existsSync(resolve(candidate, 'scripts/security/storage_disks_detect.sh'))) {
        return candidate;
      }
    }
    return process.cwd();
  }
}
