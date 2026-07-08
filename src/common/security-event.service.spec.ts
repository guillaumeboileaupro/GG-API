import { appConfig } from './config';
import { SecurityEventService } from './security-event.service';

describe('SecurityEventService', () => {
  let service: SecurityEventService;
  let eventModel: Record<string, any>;
  const originalTtl = appConfig.securityEventsTtlSec;
  const originalWindowMs = appConfig.securityAlertWindowMs;
  const originalThreshold = appConfig.securityAlertThreshold;

  beforeEach(() => {
    eventModel = {
      collection: {
        createIndex: jest.fn().mockResolvedValue(undefined)
      },
      create: jest.fn().mockResolvedValue(undefined),
      countDocuments: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn()
    };
    service = new SecurityEventService(eventModel as any);
    appConfig.securityEventsTtlSec = originalTtl;
    appConfig.securityAlertWindowMs = originalWindowMs;
    appConfig.securityAlertThreshold = originalThreshold;
  });

  afterEach(() => {
    appConfig.securityEventsTtlSec = originalTtl;
    appConfig.securityAlertWindowMs = originalWindowMs;
    appConfig.securityAlertThreshold = originalThreshold;
    jest.restoreAllMocks();
  });

  it('ensures the TTL index on module init and falls back to a minimum TTL', async () => {
    appConfig.securityEventsTtlSec = 120;

    await service.onModuleInit();

    expect(eventModel.collection.createIndex).toHaveBeenCalledWith(
      { timestamp: 1 },
      { expireAfterSeconds: 3600 }
    );
  });

  it('swallows TTL index errors during module init', async () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    eventModel.collection.createIndex.mockRejectedValue(new Error('boom'));

    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Unable to ensure TTL index'));
  });

  it('logs non-Error TTL failures defensively', async () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    eventModel.collection.createIndex.mockRejectedValue('boom-string');

    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('boom-string'));
  });

  it('uses the default TTL when the configured value is not finite', async () => {
    appConfig.securityEventsTtlSec = Number.NaN;

    await service.onModuleInit();

    expect(eventModel.collection.createIndex).toHaveBeenCalledWith(
      { timestamp: 1 },
      { expireAfterSeconds: 15552000 }
    );
  });

  it('appends sanitized security events and ignores persistence errors', async () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await service.append({
      type: ' auth_login_failed ',
      severity: 'alert',
      message: '  hello \n',
      ip: ' 127.0.0.1 \u0000',
      requestId: ' req-1 ',
      userId: ' user-1 ',
      emailMasked: ' us***@example.com ',
      path: ' /login ',
      method: ' post ',
      userAgent: ' browser ',
      metadata: { a: 1 }
    });

    expect(eventModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'auth_login_failed',
        severity: 'alert',
        message: 'hello',
        ip: '127.0.0.1',
        requestId: 'req-1',
        userId: 'user-1',
        emailMasked: 'us***@example.com',
        path: '/login',
        method: 'POST',
        userAgent: 'browser',
        metadata: { a: 1 },
        timestamp: expect.any(Date)
      })
    );

    eventModel.create.mockRejectedValueOnce(new Error('write failed'));
    await expect(service.append({ type: 'x' })).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Unable to persist security event 'x'"));

    eventModel.create.mockRejectedValueOnce('write failed as string');
    await expect(service.append({ type: 'y' })).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Unable to persist security event 'y': write failed as string"));
  });

  it('detects a spike and appends an alert event once threshold is crossed', async () => {
    appConfig.securityAlertWindowMs = 60_000;
    appConfig.securityAlertThreshold = 3;
    eventModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(3) });
    eventModel.findOne.mockReturnValue({ exec: () => Promise.resolve(null) });

    const appendSpy = jest.spyOn(service, 'append');

    await service.appendWithSpikeAlert({
      type: 'auth_login_failed',
      ip: '127.0.0.1'
    });

    expect(appendSpy).toHaveBeenCalledTimes(2);
    expect(appendSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'auth_login_failed_spike',
        severity: 'alert',
        ip: '127.0.0.1',
        metadata: expect.objectContaining({
          sourceType: 'auth_login_failed',
          count: 3,
          threshold: 3,
          windowMs: 60000
        })
      })
    );
  });

  it('does not evaluate spikes when ip is missing or when a spike already exists', async () => {
    const appendSpy = jest.spyOn(service, 'append');
    eventModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(10) });
    eventModel.findOne.mockReturnValue({ exec: () => Promise.resolve({ _id: 'existing' }) });

    await service.appendWithSpikeAlert({ type: 'auth_login_failed', ip: '' });
    await service.appendWithSpikeAlert({ type: 'auth_login_failed', ip: '127.0.0.1' });

    expect(eventModel.countDocuments).toHaveBeenCalledTimes(1);
    expect(appendSpy).toHaveBeenCalledTimes(2);
  });

  it('swallows spike evaluation errors', async () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    eventModel.countDocuments.mockReturnValue({ exec: () => Promise.reject(new Error('db failed')) });
    eventModel.findOne.mockReturnValue({ exec: () => Promise.resolve(null) });

    await expect(service.appendWithSpikeAlert({ type: 'auth_login_failed', ip: '127.0.0.1' })).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Unable to evaluate security spike for 'auth_login_failed'"));
  });

  it('falls back to the generic source type when the incoming event type is empty', async () => {
    eventModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(1) });
    eventModel.findOne.mockReturnValue({ exec: () => Promise.resolve(null) });

    await service.appendWithSpikeAlert({ type: '   ', ip: '127.0.0.1' }, { threshold: 5 });

    expect(eventModel.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'security_event'
      })
    );
  });

  it('stops spike creation when the count stays below the threshold and normalizes custom options', async () => {
    eventModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(1) });
    eventModel.findOne.mockReturnValue({ exec: () => Promise.resolve(null) });
    const appendSpy = jest.spyOn(service, 'append');

    await service.appendWithSpikeAlert(
      {
        type: ' auth_login_failed ',
        ip: ' 127.0.0.1 ',
        method: '\u0000'
      },
      {
        windowMs: 10,
        threshold: 1,
        spikeType: ' custom_spike '
      }
    );

    expect(eventModel.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'auth_login_failed',
        ip: '127.0.0.1'
      })
    );
    expect(eventModel.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'custom_spike',
        ip: '127.0.0.1'
      })
    );
    expect(appendSpy).toHaveBeenCalledTimes(1);
  });

  it('lists events with sanitized filters and normalized limits', async () => {
    const exec = jest.fn().mockResolvedValue(['row']);
    const limit = jest.fn().mockReturnValue({ exec });
    const sort = jest.fn().mockReturnValue({ limit });
    eventModel.find.mockReturnValue({ sort });

    await expect(
      service.list({
        limit: 5000,
        severity: 'alert',
        type: ' auth_login_failed ',
        ip: ' 127.0.0.1 '
      })
    ).resolves.toEqual(['row']);

    expect(eventModel.find).toHaveBeenCalledWith({
      severity: 'alert',
      type: 'auth_login_failed',
      ip: '127.0.0.1'
    });
    expect(limit).toHaveBeenCalledWith(1000);

    await service.list({ limit: 0 });
    expect(limit).toHaveBeenLastCalledWith(200);
  });

  it('uses the default list limit and default payload values when inputs are empty', async () => {
    const exec = jest.fn().mockResolvedValue(['row']);
    const limit = jest.fn().mockReturnValue({ exec });
    const sort = jest.fn().mockReturnValue({ limit });
    eventModel.find.mockReturnValue({ sort });

    await expect(service.append({ type: '', method: '  ', metadata: undefined })).resolves.toBeUndefined();
    expect(eventModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'security_event',
        severity: 'warn',
        method: '',
        metadata: {}
      })
    );

    await expect(service.list()).resolves.toEqual(['row']);
    expect(eventModel.find).toHaveBeenLastCalledWith({});
    expect(limit).toHaveBeenLastCalledWith(200);
  });
});
