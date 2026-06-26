import { ServiceUnavailableException } from '@nestjs/common';

const redisInstances: Array<Record<string, any>> = [];

jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => {
    const handlers: Record<string, (...args: any[]) => void> = {};
    const instance = {
      status: 'wait',
      on: jest.fn((event: string, handler: (...args: any[]) => void) => {
        handlers[event] = handler;
      }),
      connect: jest.fn().mockResolvedValue(undefined),
      quit: jest.fn().mockResolvedValue(undefined),
      set: jest.fn().mockResolvedValue('OK'),
      get: jest.fn().mockResolvedValue(null),
      multi: jest.fn(() => ({
        get: jest.fn().mockReturnThis(),
        del: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([])
      })),
      __handlers: handlers
    };
    redisInstances.push(instance);
    return instance;
  });
});

import { EphemeralStateService } from './ephemeral-state.service';

describe('EphemeralStateService', () => {
  let service: EphemeralStateService;
  let redis: Record<string, any>;

  beforeEach(() => {
    redisInstances.length = 0;
    service = new EphemeralStateService();
    redis = redisInstances[0];
  });

  it('connects lazily and stores json values with a positive ttl', async () => {
    await service.setJson('auth:key', { ok: true }, 60000);

    expect(redis.connect).toHaveBeenCalled();
    expect(redis.set).toHaveBeenCalledWith('auth:key', JSON.stringify({ ok: true }), 'PX', 60000);
  });

  it('rejects invalid ttl values before hitting redis', async () => {
    await expect(service.setJson('auth:key', { ok: true }, 0)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('reads and parses json values and returns null when absent', async () => {
    redis.get.mockResolvedValueOnce(JSON.stringify({ answer: 42 })).mockResolvedValueOnce(null);

    await expect(service.getJson<{ answer: number }>('state:1')).resolves.toEqual({ answer: 42 });
    await expect(service.getJson('state:2')).resolves.toBeNull();
  });

  it('consumes json values through redis multi and returns null for non-string payloads', async () => {
    const exec = jest.fn().mockResolvedValueOnce([[null, JSON.stringify({ once: true })]]).mockResolvedValueOnce([[null, null]]);
    const chain = {
      get: jest.fn().mockReturnThis(),
      del: jest.fn().mockReturnThis(),
      exec
    };
    redis.multi.mockReturnValue(chain);

    await expect(service.consumeJson<{ once: boolean }>('state:1')).resolves.toEqual({ once: true });
    await expect(service.consumeJson('state:2')).resolves.toBeNull();
    expect(chain.get).toHaveBeenCalledWith('state:1');
    expect(chain.del).toHaveBeenCalledWith('state:1');
  });

  it('wraps redis failures in ServiceUnavailableException', async () => {
    redis.set.mockRejectedValueOnce(new Error('down'));
    redis.get.mockRejectedValueOnce(new Error('down'));
    redis.multi.mockImplementationOnce(() => {
      throw new Error('down');
    });

    await expect(service.setJson('k', { ok: true }, 1)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.getJson('k')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.consumeJson('k')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('logs redis error only once until a ready event resets the warning guard', () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    redis.__handlers.error(new Error('first'));
    redis.__handlers.error(new Error('second'));
    expect(warnSpy).toHaveBeenCalledTimes(1);

    redis.__handlers.ready();
    redis.__handlers.error(new Error('third'));
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it('ignores redis quit failures during module destroy', async () => {
    redis.quit.mockRejectedValueOnce(new Error('quit failed'));

    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });
});
