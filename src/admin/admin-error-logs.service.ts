import { Injectable } from '@nestjs/common';
import { CentralErrorLogEntry, CentralErrorLogSource, ErrorLogService } from '../common/error-log.service';

export type AdminErrorLogDto = CentralErrorLogEntry;

export type AdminErrorLogsListDto = {
  logFile: string;
  total: number;
  items: AdminErrorLogDto[];
};

type FilterOptions = {
  limit?: number;
  source?: CentralErrorLogSource;
  statusCode?: number;
  q?: string;
  fromTs?: number;
  toTs?: number;
};

@Injectable()
export class AdminErrorLogsService {
  constructor(private readonly errorLogs: ErrorLogService) {}

  list(options: FilterOptions): AdminErrorLogsListDto {
    const limit = this.normalizeLimit(options.limit);
    return this.collect(options, limit);
  }

  listAll(options: Omit<FilterOptions, 'limit'>): AdminErrorLogsListDto {
    return this.collect(options);
  }

  private collect(options: Omit<FilterOptions, 'limit'>, limit?: number): AdminErrorLogsListDto {
    const { logFile, items: allItems } = this.errorLogs.readAll();
    const items: AdminErrorLogDto[] = [];
    let total = 0;

    for (let i = allItems.length - 1; i >= 0; i -= 1) {
      const entry = allItems[i];
      if (!this.matchesFilters(entry, options)) {
        continue;
      }
      total += 1;
      if (limit === undefined || items.length < limit) {
        items.push(entry);
      }
    }

    return { logFile, total, items };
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

  private matchesFilters(entry: AdminErrorLogDto, options: Omit<FilterOptions, 'limit'>): boolean {
    const ts = this.toTimestamp(entry.timestamp);
    if (Number.isFinite(options.fromTs) && (ts === null || ts < Number(options.fromTs))) {
      return false;
    }
    if (Number.isFinite(options.toTs) && (ts === null || ts > Number(options.toTs))) {
      return false;
    }

    if (options.source && entry.source !== options.source) {
      return false;
    }
    if (Number.isFinite(options.statusCode) && entry.statusCode !== Number(options.statusCode)) {
      return false;
    }

    const query = (options.q || '').trim().toLowerCase();
    if (!query) {
      return true;
    }

    const haystack = [
      entry.message,
      entry.name || '',
      entry.code || '',
      entry.method || '',
      entry.path || '',
      entry.requestId || '',
      entry.userId || '',
      entry.source,
      entry.statusCode !== undefined ? String(entry.statusCode) : ''
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  }

  private toTimestamp(value: string): number | null {
    if (!value) {
      return null;
    }
    const ts = Date.parse(value);
    return Number.isFinite(ts) ? ts : null;
  }
}
