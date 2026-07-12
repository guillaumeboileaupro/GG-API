import { AdminErrorLogsService } from './admin-error-logs.service';

describe('AdminErrorLogsService', () => {
  const readAll = jest.fn();
  const service = new AdminErrorLogsService({ readAll } as any);

  beforeEach(() => {
    readAll.mockReset();
    readAll.mockReturnValue({
      logFile: '/tmp/errors.jsonl',
      items: [
        {
          id: '1',
          timestamp: '2026-07-10T10:00:00.000Z',
          level: 'error',
          source: 'http',
          message: 'Unauthorized',
          statusCode: 401,
          method: 'GET',
          path: '/auth/me',
          requestId: 'req-1',
          userId: 'user-1'
        },
        {
          id: '2',
          timestamp: '2026-07-11T10:00:00.000Z',
          level: 'error',
          source: 'process',
          message: 'worker crashed',
          name: 'Error'
        },
        {
          id: '3',
          timestamp: '2026-07-12T10:00:00.000Z',
          level: 'error',
          source: 'http',
          message: 'Payload Too Large',
          statusCode: 413,
          method: 'POST',
          path: '/photos/upload',
          requestId: 'req-3',
          userId: 'user-2'
        }
      ]
    });
  });

  it('returns newest matching entries first and applies the default limit', () => {
    const result = service.list({});

    expect(result.logFile).toBe('/tmp/errors.jsonl');
    expect(result.total).toBe(3);
    expect(result.items.map((item) => item.id)).toEqual(['3', '2', '1']);
  });

  it('filters by source, status code and free-text query', () => {
    const sourceOnly = service.list({ source: 'process' });
    expect(sourceOnly.total).toBe(1);
    expect(sourceOnly.items.map((item) => item.id)).toEqual(['2']);

    const statusOnly = service.list({ statusCode: 413 });
    expect(statusOnly.total).toBe(1);
    expect(statusOnly.items.map((item) => item.id)).toEqual(['3']);

    const freeText = service.list({ q: '/auth/me' });
    expect(freeText.total).toBe(1);
    expect(freeText.items.map((item) => item.id)).toEqual(['1']);
  });

  it('filters by date range and supports unbounded exports', () => {
    const fromTs = Date.parse('2026-07-11T00:00:00.000Z');
    const toTs = Date.parse('2026-07-11T23:59:59.999Z');

    const result = service.listAll({ fromTs, toTs });

    expect(result.total).toBe(1);
    expect(result.items.map((item) => item.id)).toEqual(['2']);
  });

  it('normalizes invalid and oversized limits', () => {
    expect(service.list({ limit: 0 }).items).toHaveLength(3);
    expect(service.list({ limit: -5 }).items).toHaveLength(3);
    expect(service.list({ limit: 1 }).items.map((item) => item.id)).toEqual(['3']);
    expect(service.list({ limit: 5_000 }).items).toHaveLength(3);
  });
});
