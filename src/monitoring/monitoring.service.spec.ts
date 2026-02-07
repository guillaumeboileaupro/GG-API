import { MonitoringService } from './monitoring.service';

describe('MonitoringService', () => {
  let service: MonitoringService;

  beforeEach(() => {
    const modelMock = {};
    service = new MonitoringService(modelMock as any);
  });

  it('returns a stable summary JSON shape', async () => {
    const diskFixture = {
      id: 'disk1',
      name: 'Disk 1',
      model: '',
      serial: '',
      mount: '/data',
      fs: 'ext4',
      sizeGb: 100,
      usedGb: 25,
      temp: null,
      health: 'ok' as const
    };

    jest.spyOn(service as any, 'getCpuUsage').mockResolvedValue(12);
    jest.spyOn(service as any, 'getCpuTemp').mockResolvedValue(null);
    jest.spyOn(service as any, 'getLoadLabel').mockResolvedValue('0.1 / 0.2 / 0.3');
    jest.spyOn(service as any, 'getMemoryInfo').mockResolvedValue({ usedGb: 1, totalGb: 2, cachedGb: 0.5 });
    jest.spyOn(service as any, 'getUptimeHours').mockResolvedValue(10);
    jest.spyOn(service as any, 'getPingStats').mockResolvedValue({ avg: 20, jitter: 1, loss: 0 });
    jest.spyOn(service as any, 'getNetworkSpeed').mockResolvedValue({ downloadMbps: 42, uploadMbps: 8 });
    jest.spyOn(service as any, 'getActiveSessions').mockResolvedValue(5);
    jest.spyOn(service as any, 'getStorageUsage').mockResolvedValue({ usedGb: 25, totalGb: 100, percent: 25 });
    jest.spyOn(service as any, 'getDiskListWithFallback').mockResolvedValue({ disks: [diskFixture], warnings: [] });
    jest.spyOn(service as any, 'getPorts').mockResolvedValue([]);

    const summary = await service.getSummary();

    expect(summary).toEqual(
      expect.objectContaining({
        generatedAt: expect.any(String),
        hostname: expect.any(String),
        platform: expect.any(String),
        uptimeSec: expect.any(Number),
        nodeVersion: expect.any(String),
        time: expect.any(String)
      })
    );
    expect(summary.cpu).toEqual(
      expect.objectContaining({
        cores: expect.any(Number),
        load1: expect.any(Number),
        load5: expect.any(Number),
        load15: expect.any(Number),
        usage: 12
      })
    );
    expect(summary.memory).toEqual(
      expect.objectContaining({
        total: expect.any(Number),
        used: expect.any(Number),
        free: expect.any(Number),
        usedPercent: expect.any(Number)
      })
    );
    expect(summary.storage.disks).toHaveLength(1);
  });

  it('returns disks payload with compatibility fields and normalized percentages', async () => {
    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/', '/data']);
    jest.spyOn(service as any, 'getDiskListWithFallback').mockResolvedValue({
      disks: [
        {
          id: 'disk1',
          name: 'Disk 1',
          model: 'Model A',
          serial: 'SER1',
          mount: '/data',
          fs: 'ext4',
          sizeGb: 200,
          usedGb: 50,
          temp: 40,
          health: 'ok'
        }
      ],
      warnings: ['smartctl unavailable']
    });

    const disks = await service.getDisks();

    expect(disks.items).toEqual([
      expect.objectContaining({
        id: 'disk1',
        totalGb: 200,
        usedGb: 50,
        freeGb: 150,
        percent: 25
      })
    ]);
    expect(disks.volumes).toEqual([
      expect.objectContaining({
        name: 'Disk 1',
        mount: '/data',
        fsType: 'ext4',
        total: 200,
        used: 50,
        free: 150,
        usedPercent: 25
      })
    ]);
    expect(disks.specialMounts).toHaveLength(1);
    expect(disks.warnings).toEqual(['smartctl unavailable']);
  });

  it('returns network and health JSON payloads', async () => {
    jest.spyOn(service as any, 'getPingStats').mockResolvedValue({ avg: 18, jitter: 2, loss: 0 });
    jest.spyOn(service as any, 'getNetworkSpeed').mockResolvedValue({ downloadMbps: 10, uploadMbps: 3 });
    jest.spyOn(service as any, 'getActiveSessions').mockResolvedValue(4);

    const network = await service.getNetwork();
    const health = await service.getHealth();

    expect(network).toEqual(
      expect.objectContaining({
        generatedAt: expect.any(String),
        status: 'online',
        pingMs: 18,
        jitterMs: 2,
        loss: 0,
        sessions: 4,
        downloadMbps: 10,
        uploadMbps: 3
      })
    );
    expect(health).toEqual(
      expect.objectContaining({
        status: 'ok',
        time: expect.any(String),
        hostname: expect.any(String),
        uptimeSec: expect.any(Number)
      })
    );
  });
});
