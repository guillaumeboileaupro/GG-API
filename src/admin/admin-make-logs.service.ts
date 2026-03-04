import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

export type AdminMakeLogStatus = 'success' | 'failure';

export type AdminMakeLogDto = {
  runId: string;
  startedAt: string;
  endedAt: string;
  target: string;
  requestedGoals: string;
  status: AdminMakeLogStatus;
  exitCode: number;
  durationSec: number;
  cwd: string;
  user: string;
  host: string;
  command: string;
};

export type AdminMakeLogsListDto = {
  logFile: string;
  total: number;
  items: AdminMakeLogDto[];
};

type FilterOptions = {
  limit?: number;
  status?: AdminMakeLogStatus;
  target?: string;
  q?: string;
  fromTs?: number;
  toTs?: number;
};

@Injectable()
export class AdminMakeLogsService {
  private readonly logger = new Logger(AdminMakeLogsService.name);

  private readonly fallbackLogPaths = [
    '/workspace/scripts/make/logs/history.jsonl',
    path.resolve(process.cwd(), '../scripts/make/logs/history.jsonl'),
    path.resolve(process.cwd(), 'scripts/make/logs/history.jsonl'),
    path.resolve(process.cwd(), '../.make-logs/history.jsonl'),
    path.resolve(process.cwd(), '.make-logs/history.jsonl')
  ];

  list(options: FilterOptions): AdminMakeLogsListDto {
    const limit = this.normalizeLimit(options.limit);
    return this.collect(options, limit);
  }

  listAll(options: Omit<FilterOptions, 'limit'>): AdminMakeLogsListDto {
    return this.collect(options);
  }

  private collect(options: Omit<FilterOptions, 'limit'>, limit?: number): AdminMakeLogsListDto {
    const logFile = this.resolveLogFilePath();
    if (!logFile || !fs.existsSync(logFile)) {
      return { logFile, total: 0, items: [] };
    }

    try {
      const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean);
      const items: AdminMakeLogDto[] = [];
      let total = 0;

      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const parsed = this.parseLogLine(lines[i]);
        if (!parsed || !this.matchesFilters(parsed, options)) {
          continue;
        }
        total += 1;
        if (limit === undefined || items.length < limit) {
          items.push(parsed);
        }
      }

      return { logFile, total, items };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Unable to read make logs file (${logFile}): ${message}`);
      return { logFile, total: 0, items: [] };
    }
  }

  private resolveLogFilePath(): string {
    const candidates = [
      process.env.MAKE_LOG_FILE_API_PATH,
      process.env.MAKE_LOG_MIRROR_FILE,
      process.env.MAKE_LOG_FILE,
      ...this.fallbackLogPaths
    ]
      .map((value) => (value || '').trim())
      .filter(Boolean);

    const existing = candidates.find((candidate) => fs.existsSync(candidate));
    return existing ?? candidates[0] ?? this.fallbackLogPaths[0];
  }

  private normalizeLimit(value?: number): number {
    if (!Number.isFinite(value)) {
      return 200;
    }
    const n = Math.floor(Number(value));
    if (n <= 0) {
      return 200;
    }
    return Math.min(n, 1000);
  }

  private matchesFilters(entry: AdminMakeLogDto, options: Omit<FilterOptions, 'limit'>): boolean {
    const startedAtTs = this.toTimestamp(entry.startedAt);
    if (Number.isFinite(options.fromTs) && (startedAtTs === null || startedAtTs < Number(options.fromTs))) {
      return false;
    }
    if (Number.isFinite(options.toTs) && (startedAtTs === null || startedAtTs > Number(options.toTs))) {
      return false;
    }

    if (options.status && entry.status !== options.status) {
      return false;
    }

    const target = (options.target || '').trim();
    if (target && entry.target !== target) {
      return false;
    }

    const query = (options.q || '').trim().toLowerCase();
    if (!query) {
      return true;
    }

    const haystack = [
      entry.target,
      entry.requestedGoals,
      entry.status,
      entry.user,
      entry.host,
      entry.cwd,
      entry.command
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(query);
  }

  private parseLogLine(line: string): AdminMakeLogDto | null {
    try {
      const data: JsonValue = JSON.parse(line);
      if (!data || typeof data !== 'object') {
        return null;
      }
      const item = data as Record<string, JsonValue>;
      const status = item.status === 'success' ? 'success' : item.status === 'failure' ? 'failure' : null;
      if (!status) {
        return null;
      }

      return {
        runId: this.toString(item.runId),
        startedAt: this.toString(item.startedAt),
        endedAt: this.toString(item.endedAt),
        target: this.toString(item.target),
        requestedGoals: this.toString(item.requestedGoals),
        status,
        exitCode: this.toNumber(item.exitCode),
        durationSec: this.toNumber(item.durationSec),
        cwd: this.toString(item.cwd),
        user: this.toString(item.user),
        host: this.toString(item.host),
        command: this.toString(item.command)
      };
    } catch {
      return null;
    }
  }

  private toString(value: JsonValue): string {
    return typeof value === 'string' ? value : '';
  }

  private toNumber(value: JsonValue): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }

  private toTimestamp(value: string): number | null {
    if (!value) {
      return null;
    }
    const ts = Date.parse(value);
    return Number.isFinite(ts) ? ts : null;
  }
}
