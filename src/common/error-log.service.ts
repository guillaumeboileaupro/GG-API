import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

export type CentralErrorLogSource = 'http' | 'process';

export type CentralErrorLogEntry = {
  id: string;
  timestamp: string;
  level: 'error';
  source: CentralErrorLogSource;
  message: string;
  name?: string;
  code?: string;
  statusCode?: number;
  method?: string;
  path?: string;
  requestId?: string;
  userId?: string;
  ip?: string;
  userAgent?: string;
  stack?: string;
};

type AppendOptions = {
  source: CentralErrorLogSource;
  message: string;
  name?: string;
  code?: string;
  statusCode?: number;
  method?: string;
  path?: string;
  requestId?: string;
  userId?: string;
  ip?: string;
  userAgent?: string;
  stack?: string;
  timestamp?: string;
};

type ReadResult = {
  logFile: string;
  items: CentralErrorLogEntry[];
};

@Injectable()
export class ErrorLogService {
  private readonly logger = new Logger(ErrorLogService.name);
  private writeQueue: Promise<void> = Promise.resolve();

  private readonly fallbackLogPaths = [
    '/tmp/gg-project/error-logs/errors.jsonl',
    '/tmp/error-logs/errors.jsonl',
    '/workspace/scripts/make/logs/errors.jsonl',
    path.resolve(process.cwd(), '../scripts/make/logs/errors.jsonl'),
    path.resolve(process.cwd(), 'scripts/make/logs/errors.jsonl'),
    path.resolve(process.cwd(), '../.app-logs/errors.jsonl'),
    path.resolve(process.cwd(), '.app-logs/errors.jsonl')
  ];

  append(options: AppendOptions): void {
    const logFile = this.resolveLogFilePath();
    const mirrorFile = this.resolveMirrorLogFilePath(logFile);
    const entry: CentralErrorLogEntry = {
      id: this.buildId(),
      timestamp: options.timestamp || new Date().toISOString(),
      level: 'error',
      source: options.source,
      message: this.normalizeString(options.message, 2000),
      ...(this.withOptional('name', options.name, 256)),
      ...(this.withOptional('code', options.code, 128)),
      ...(this.withOptionalNumber('statusCode', options.statusCode)),
      ...(this.withOptional('method', options.method, 32)),
      ...(this.withOptional('path', options.path, 2048)),
      ...(this.withOptional('requestId', options.requestId, 128)),
      ...(this.withOptional('userId', options.userId, 128)),
      ...(this.withOptional('ip', options.ip, 128)),
      ...(this.withOptional('userAgent', options.userAgent, 512)),
      ...(this.withOptional('stack', options.stack, 20000))
    };

    const line = `${JSON.stringify(entry)}\n`;
    this.writeQueue = this.writeQueue
      .then(async () => {
        await this.appendLine(logFile, line);
        if (mirrorFile && mirrorFile !== logFile) {
          await this.appendLine(mirrorFile, line);
        }
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Unable to append error log line: ${message}`);
      });
  }

  readAll(): ReadResult {
    const logFile = this.resolveLogFilePath();
    if (!logFile || !fs.existsSync(logFile)) {
      return { logFile, items: [] };
    }

    try {
      const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean);
      const items: CentralErrorLogEntry[] = [];
      for (const line of lines) {
        const parsed = this.parseLogLine(line);
        if (parsed) {
          items.push(parsed);
        }
      }
      return { logFile, items };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Unable to read error logs file (${logFile}): ${message}`);
      return { logFile, items: [] };
    }
  }

  private resolveLogFilePath(): string {
    const candidates = [
      process.env.APP_ERROR_LOG_FILE_API_PATH,
      process.env.APP_ERROR_LOG_FILE,
      process.env.MAKE_ERROR_LOG_FILE,
      ...this.fallbackLogPaths
    ]
      .map((value) => (value || '').trim())
      .filter(Boolean);

    const existingWritable = candidates.find((candidate) => fs.existsSync(candidate) && this.canWritePath(candidate));
    if (existingWritable) {
      return existingWritable;
    }

    const creatable = candidates.find((candidate) => this.canWritePath(candidate));
    if (creatable) {
      return creatable;
    }

    const existing = candidates.find((candidate) => fs.existsSync(candidate));
    return existing ?? candidates[0] ?? this.fallbackLogPaths[0];
  }

  private resolveMirrorLogFilePath(primaryPath: string): string | null {
    const candidates = [
      process.env.APP_ERROR_LOG_MIRROR_FILE,
      process.env.MAKE_ERROR_LOG_MIRROR_FILE,
      '/workspace/scripts/make/logs/errors.jsonl',
      path.resolve(process.cwd(), '../scripts/make/logs/errors.jsonl'),
      path.resolve(process.cwd(), 'scripts/make/logs/errors.jsonl')
    ]
      .map((value) => (value || '').trim())
      .filter(Boolean);

    const candidate = candidates.find((value) => value !== primaryPath && this.canWritePath(value));
    return candidate || null;
  }

  private async appendLine(filePath: string, line: string): Promise<void> {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.appendFile(filePath, line, 'utf8');
  }

  private canWritePath(filePath: string): boolean {
    try {
      if (fs.existsSync(filePath)) {
        fs.accessSync(filePath, fs.constants.W_OK);
        return true;
      }
      let dir = path.dirname(filePath);
      while (!fs.existsSync(dir)) {
        const parent = path.dirname(dir);
        if (parent === dir) {
          return false;
        }
        dir = parent;
      }
      fs.accessSync(dir, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  private parseLogLine(line: string): CentralErrorLogEntry | null {
    try {
      const data = JSON.parse(line) as Record<string, JsonValue>;
      const source = data.source === 'http' || data.source === 'process' ? data.source : null;
      if (!source) {
        return null;
      }
      const timestamp = this.normalizeString(data.timestamp, 128);
      const message = this.normalizeString(data.message, 2000);
      if (!timestamp || !message) {
        return null;
      }

      return {
        id: this.normalizeString(data.id, 128) || this.buildId(),
        timestamp,
        level: 'error',
        source,
        message,
        ...(this.withOptional('name', data.name, 256)),
        ...(this.withOptional('code', data.code, 128)),
        ...(this.withOptionalNumber('statusCode', data.statusCode)),
        ...(this.withOptional('method', data.method, 32)),
        ...(this.withOptional('path', data.path, 2048)),
        ...(this.withOptional('requestId', data.requestId, 128)),
        ...(this.withOptional('userId', data.userId, 128)),
        ...(this.withOptional('ip', data.ip, 128)),
        ...(this.withOptional('userAgent', data.userAgent, 512)),
        ...(this.withOptional('stack', data.stack, 20000))
      };
    } catch {
      return null;
    }
  }

  private normalizeString(value: JsonValue, maxLength: number): string {
    if (typeof value !== 'string') {
      return '';
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return '';
    }
    return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
  }

  private withOptional<K extends keyof CentralErrorLogEntry>(
    key: K,
    rawValue: JsonValue,
    maxLength: number
  ): Partial<CentralErrorLogEntry> {
    const value = this.normalizeString(rawValue, maxLength);
    if (!value) {
      return {};
    }
    return { [key]: value } as Partial<CentralErrorLogEntry>;
  }

  private withOptionalNumber<K extends keyof CentralErrorLogEntry>(
    key: K,
    rawValue: JsonValue
  ): Partial<CentralErrorLogEntry> {
    if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
      return {};
    }
    return { [key]: rawValue } as Partial<CentralErrorLogEntry>;
  }

  private buildId(): string {
    return `${Date.now()}-${process.pid}-${Math.floor(Math.random() * 100000)}`;
  }
}
