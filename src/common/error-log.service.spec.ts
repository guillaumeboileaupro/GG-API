import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ErrorLogService } from './error-log.service';

describe('ErrorLogService', () => {
  let service: ErrorLogService;
  let tempDir: string;
  let primaryFile: string;
  let mirrorFile: string;
  const originalApiPath = process.env.APP_ERROR_LOG_FILE_API_PATH;
  const originalLogFile = process.env.APP_ERROR_LOG_FILE;
  const originalMirror = process.env.APP_ERROR_LOG_MIRROR_FILE;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-error-log-'));
    primaryFile = path.join(tempDir, 'errors.jsonl');
    mirrorFile = path.join(tempDir, 'mirror', 'errors.jsonl');
    process.env.APP_ERROR_LOG_FILE_API_PATH = primaryFile;
    process.env.APP_ERROR_LOG_FILE = primaryFile;
    process.env.APP_ERROR_LOG_MIRROR_FILE = mirrorFile;
    service = new ErrorLogService();
  });

  afterEach(() => {
    process.env.APP_ERROR_LOG_FILE_API_PATH = originalApiPath;
    process.env.APP_ERROR_LOG_FILE = originalLogFile;
    process.env.APP_ERROR_LOG_MIRROR_FILE = originalMirror;
    fs.rmSync(tempDir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it('appends a normalized error line and mirrors it when configured', async () => {
    service.append({
      source: 'http',
      message: '  request failed  ',
      method: ' post ',
      path: ' /api/test ',
      requestId: ' req-1 ',
      userId: ' user-1 ',
      ip: ' 127.0.0.1 ',
      statusCode: 500,
      userAgent: ' browser ',
      stack: ' stack '
    });

    await (service as any).writeQueue;

    const primaryLines = fs.readFileSync(primaryFile, 'utf8').trim().split('\n');
    const mirrorLines = fs.readFileSync(mirrorFile, 'utf8').trim().split('\n');
    const parsed = JSON.parse(primaryLines[0]);

    expect(primaryLines).toHaveLength(1);
    expect(mirrorLines).toEqual(primaryLines);
    expect(parsed).toEqual(
      expect.objectContaining({
        level: 'error',
        source: 'http',
        message: 'request failed',
        method: 'post',
        path: '/api/test',
        requestId: 'req-1',
        userId: 'user-1',
        ip: '127.0.0.1',
        statusCode: 500,
        userAgent: 'browser',
        stack: 'stack'
      })
    );
  });

  it('logs append failures without throwing', async () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    const appendSpy = jest.spyOn(fs.promises, 'appendFile').mockRejectedValue(new Error('disk full'));

    service.append({ source: 'process', message: 'boom' });
    await (service as any).writeQueue;

    expect(appendSpy).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Unable to append error log line'));
  });

  it('logs non-Error append failures without throwing', async () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(fs.promises, 'appendFile').mockRejectedValue('disk full as string');

    service.append({ source: 'process', message: 'boom' });
    await (service as any).writeQueue;

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('disk full as string'));
  });

  it('reads back parsed entries and skips invalid lines', async () => {
    fs.mkdirSync(path.dirname(primaryFile), { recursive: true });
    fs.writeFileSync(
      primaryFile,
      [
        JSON.stringify({
          id: '1',
          timestamp: '2024-01-01T00:00:00.000Z',
          source: 'http',
          message: 'hello',
          method: 'GET'
        }),
        'not-json',
        JSON.stringify({
          id: '2',
          timestamp: '',
          source: 'http',
          message: 'bad'
        })
      ].join('\n'),
      'utf8'
    );

    const result = service.readAll();

    expect(result.logFile).toBe(primaryFile);
    expect(result.items).toEqual([
      {
        id: '1',
        timestamp: '2024-01-01T00:00:00.000Z',
        level: 'error',
        source: 'http',
        message: 'hello',
        method: 'GET'
      }
    ]);
  });

  it('returns an empty list when the file is missing or unreadable', () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    expect(service.readAll()).toEqual({ logFile: primaryFile, items: [] });

    fs.rmSync(primaryFile, { force: true });
    fs.mkdirSync(primaryFile, { recursive: true });

    expect(service.readAll()).toEqual({ logFile: primaryFile, items: [] });
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Unable to read error logs file'));
  });

  it('logs non-Error read failures and returns an empty list', async () => {
    jest.doMock('fs', () => {
      const actual = jest.requireActual('fs');
      return {
        ...actual,
        existsSync: jest.fn((target: fs.PathLike) => String(target) === primaryFile),
        readFileSync: jest.fn(() => {
          throw 'bad read as string';
        })
      };
    });

    try {
      await jest.isolateModulesAsync(async () => {
        const { ErrorLogService: IsolatedErrorLogService } = await import('./error-log.service');
        const isolatedService = new IsolatedErrorLogService();
        const warnSpy = jest.spyOn((isolatedService as any).logger, 'warn').mockImplementation(() => undefined);

        expect(isolatedService.readAll()).toEqual({ logFile: primaryFile, items: [] });
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('bad read as string'));
      });
    } finally {
      jest.dontMock('fs');
    }
  });

  it('logs Error-based read failures and returns an empty list', async () => {
    jest.doMock('fs', () => {
      const actual = jest.requireActual('fs');
      return {
        ...actual,
        existsSync: jest.fn((target: fs.PathLike) => String(target) === primaryFile),
        readFileSync: jest.fn(() => {
          throw new Error('bad read error');
        })
      };
    });

    try {
      await jest.isolateModulesAsync(async () => {
        const { ErrorLogService: IsolatedErrorLogService } = await import('./error-log.service');
        const isolatedService = new IsolatedErrorLogService();
        const warnSpy = jest.spyOn((isolatedService as any).logger, 'warn').mockImplementation(() => undefined);

        expect(isolatedService.readAll()).toEqual({ logFile: primaryFile, items: [] });
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('bad read error'));
      });
    } finally {
      jest.dontMock('fs');
    }
  });

  it('prefers existing writable files and falls back to creatable paths', () => {
    fs.mkdirSync(path.dirname(primaryFile), { recursive: true });
    fs.writeFileSync(primaryFile, '', 'utf8');

    expect((service as any).resolveLogFilePath()).toBe(primaryFile);
    expect((service as any).resolveMirrorLogFilePath(primaryFile)).toBe(mirrorFile);
    expect((service as any).resolveMirrorLogFilePath(mirrorFile)).not.toBe(mirrorFile);
  });

  it('covers remaining log path fallbacks directly', () => {
    process.env.APP_ERROR_LOG_FILE_API_PATH = '/tmp/gg-custom-errors.jsonl';
    process.env.APP_ERROR_LOG_FILE = '';
    process.env.MAKE_ERROR_LOG_FILE = '';

    const canWriteSpy = jest.spyOn(service as any, 'canWritePath').mockReturnValue(false);
    expect((service as any).resolveLogFilePath()).toBe('/tmp/gg-custom-errors.jsonl');
    canWriteSpy.mockRestore();

    const fallbackOnlyService = new ErrorLogService() as any;
    fallbackOnlyService.fallbackLogPaths = [];
    delete process.env.APP_ERROR_LOG_FILE_API_PATH;
    delete process.env.APP_ERROR_LOG_FILE;
    delete process.env.MAKE_ERROR_LOG_FILE;
    expect(fallbackOnlyService.resolveLogFilePath()).toBeUndefined();
  });

  it('returns no mirror path when no writable mirror candidate exists', () => {
    const canWriteSpy = jest.spyOn(service as any, 'canWritePath').mockReturnValue(false);

    expect((service as any).resolveMirrorLogFilePath(primaryFile)).toBeNull();

    canWriteSpy.mockRestore();
  });

  it('falls back to existing non-writable paths and handles unwritable parent chains', () => {
    fs.mkdirSync(path.dirname(primaryFile), { recursive: true });
    fs.writeFileSync(primaryFile, '', 'utf8');
    const canWriteSpy = jest.spyOn(service as any, 'canWritePath').mockReturnValue(false);

    expect((service as any).resolveLogFilePath()).toBe(primaryFile);

    canWriteSpy.mockRestore();
    expect((service as any).canWritePath('/proc/errors.jsonl')).toBe(false);
  });

  it('returns false when parent resolution reaches a missing filesystem root', async () => {
    jest.doMock('fs', () => {
      const actual = jest.requireActual('fs');
      return {
        ...actual,
        existsSync: jest.fn(() => false)
      };
    });

    try {
      await jest.isolateModulesAsync(async () => {
        const { ErrorLogService: IsolatedErrorLogService } = await import('./error-log.service');
        const isolatedService = new IsolatedErrorLogService();

        expect((isolatedService as any).canWritePath('/missing-root/path/errors.jsonl')).toBe(false);
      });
    } finally {
      jest.dontMock('fs');
    }
  });

  it('parses defensive helper branches for invalid sources and generated ids', () => {
    expect((service as any).parseLogLine('{"source":"other","timestamp":"2024-01-01","message":"x"}')).toBeNull();

    const parsed = (service as any).parseLogLine(
      JSON.stringify({
        source: 'process',
        timestamp: ' 2024-01-01T00:00:00.000Z ',
        message: ' boom ',
        statusCode: '500',
        name: ' ErrorName '
      })
    );

    expect(parsed).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        source: 'process',
        timestamp: '2024-01-01T00:00:00.000Z',
        message: 'boom',
        name: 'ErrorName'
      })
    );
    expect(parsed.statusCode).toBeUndefined();
    expect((service as any).withOptionalNumber('statusCode', Number.NaN)).toEqual({});
  });

  it('truncates oversized strings and drops empty optional fields', () => {
    expect((service as any).normalizeString('  abcdef  ', 3)).toBe('abc');
    expect((service as any).withOptional('message', '   ', 10)).toEqual({});
  });
});
