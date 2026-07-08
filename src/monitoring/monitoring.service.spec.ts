jest.mock('child_process', () => ({
  execFile: jest.fn()
}));

import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import { appConfig } from '../common/config';
import { MonitoringService } from './monitoring.service';

const execFileMock = execFile as unknown as jest.Mock;

describe('MonitoringService', () => {
  let service: MonitoringService;
  let modelMock: Record<string, any>;

  beforeEach(() => {
    modelMock = {
      findOne: jest.fn(),
      create: jest.fn()
    };
    service = new MonitoringService(modelMock as any);
    jest.clearAllMocks();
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
    jest.spyOn(service as any, 'getContainerMemoryInfo').mockResolvedValue({ usedMb: null, limitMb: null, usedPercent: null });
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

  it('updates an existing port and creates default config when missing', async () => {
    const savedConfig = { ports: [{ id: 'api', name: 'API', open: true }], save: jest.fn().mockResolvedValue(undefined) };
    modelMock.findOne.mockReturnValueOnce({ exec: () => Promise.resolve(null) }).mockReturnValueOnce({ exec: () => Promise.resolve(savedConfig) });
    modelMock.create.mockResolvedValue(savedConfig);

    const createdConfig = await (service as any).getOrCreateConfig();
    const updated = await service.updatePort('api', { open: false, description: 'Updated' } as any);

    expect(createdConfig).toBe(savedConfig);
    expect(modelMock.create).toHaveBeenCalled();
    expect(savedConfig.save).toHaveBeenCalled();
    expect(updated).toEqual(expect.objectContaining({ id: 'api', open: false, description: 'Updated' }));
  });

  it('parses process and filesystem command output and handles fallbacks', async () => {
    execFileMock
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: '123 root 10.5 2.5 20480 40960 88 node\nbad line\n'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: 'Filesystem Type 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 ext4 1048576 524288 524288 50% /data\n tmpfs tmpfs 1024 10 1014 1% /run\n'
        })
      );
    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/', '/data']);

    const processes = await service.getProcesses(5);
    const filesystems = await service.getFilesystems();

    expect(processes).toEqual({
      generatedAt: expect.any(String),
      total: 1,
      items: [
        {
          pid: 123,
          user: 'root',
          cpuPercent: 10.5,
          memPercent: 2.5,
          rssMb: 20,
          vszMb: 40,
          elapsedSec: 88,
          command: 'node'
        }
      ]
    });
    expect(filesystems.items).toEqual([
      expect.objectContaining({
        device: '/dev/sda1',
        mount: '/data',
        fsType: 'ext4',
        usedPercent: 50
      })
    ]);
    expect(filesystems.specialMounts).toEqual(['/data']);
  });

  it('parses docker memory stats and linux cgroup fallback', async () => {
    const fsMod = await import('fs');
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
      cb(null, {
        stdout: 'gg-project-api\t512MiB / 2GiB\n'
      })
    );

    const dockerInfo = await (service as any).getContainerMemoryInfo();
    expect(dockerInfo).toEqual({ usedMb: 512, limitMb: 2048, usedPercent: 25 });

    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null) => void) => cb(new Error('docker down')));
    jest.spyOn(fsMod.promises, 'readFile')
      .mockResolvedValueOnce('104857600')
      .mockResolvedValueOnce('209715200');

    const cgroupInfo = await (service as any).getContainerMemoryInfo();
    expect(cgroupInfo).toEqual({ usedMb: 100, limitMb: 200, usedPercent: 50 });
  });

  it('builds disk fallback data and helper branches consistently', async () => {
    jest.spyOn(service as any, 'getDfMap').mockResolvedValue({
      '/data': { sizeGb: 100, usedGb: 80, freeGb: 20, fsType: 'ext4' }
    });
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null) => void) => cb(new Error('lsblk missing')));
    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/data']);

    const result = await (service as any).getDiskListWithFallback();

    expect(result.warnings).toContain('lsblk unavailable');
    expect(result.disks).toEqual([
      expect.objectContaining({
        mount: '/data',
        sizeGb: 100,
        usedGb: 80,
        health: 'warning'
      })
    ]);

    expect((service as any).resolveConnectionStatus(null)).toBe('offline');
    expect((service as any).resolveConnectionStatus({ avg: 151, jitter: 1, loss: 0 })).toBe('degraded');
    expect((service as any).resolveConnectionStatus({ avg: 20, jitter: 1, loss: 0 })).toBe('online');
    expect((service as any).parseDockerMemoryToBytes('1.5GiB')).toBe(1.5 * 1024 ** 3);
    expect((service as any).parseDockerMemoryToBytes('bad')).toBeNull();
    expect((service as any).healthFromPercent(95)).toBe('critical');
    expect((service as any).healthFromPercent(80)).toBe('warning');
    expect((service as any).healthFromPercent(20)).toBe('ok');
  });

  it('reads cpu temp, cached memory, ping and network stats from linux sources', async () => {
    const readFileSpy = jest.spyOn(fs, 'readFile');
    jest
      .spyOn(fs, 'readdir')
      .mockResolvedValue(['thermal_zone0', 'thermal_zone1'] as any);
    readFileSpy
      .mockResolvedValueOnce('gpu')
      .mockResolvedValueOnce('cpu')
      .mockResolvedValueOnce('42000')
      .mockResolvedValueOnce('Cached:          1048576 kB\n');

    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
      cb(null, {
        stdout: '3 packets transmitted, 3 received, 0% packet loss\nrtt min/avg/max/mdev = 10.000/20.000/30.000/4.000 ms\n'
      })
    );

    jest
      .spyOn(service as any, 'readNetDev')
      .mockResolvedValueOnce({ rxBytes: 1_000_000, txBytes: 500_000, ts: 1_000 })
      .mockResolvedValueOnce({ rxBytes: 3_000_000, txBytes: 1_500_000, ts: 2_000 });
    jest.spyOn(service as any, 'delay').mockResolvedValue(undefined);

    await expect((service as any).getCpuTemp()).resolves.toBe(42);
    await expect((service as any).getCachedMemoryGb()).resolves.toBe(1);
    await expect((service as any).getPingStats()).resolves.toEqual({ avg: 20, jitter: 4, loss: 0 });
    await expect((service as any).getNetworkSpeed()).resolves.toEqual({ downloadMbps: 16, uploadMbps: 8 });
  });

  it('returns safe fallbacks when linux metric sources or commands fail', async () => {
    jest.spyOn(fs, 'readdir').mockRejectedValue(new Error('no thermal'));
    jest.spyOn(fs, 'readFile').mockRejectedValue(new Error('no file'));
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null) => void) => cb(new Error('ping down')));
    jest.spyOn(service as any, 'readNetDev').mockResolvedValue(null);

    await expect((service as any).getCpuTemp()).resolves.toBeNull();
    await expect((service as any).getCachedMemoryGb()).resolves.toBe(0);
    await expect((service as any).getPingStats()).resolves.toBeNull();
    await expect((service as any).getNetworkSpeed()).resolves.toEqual({ downloadMbps: 0, uploadMbps: 0 });
  });

  it('parses storage usage, df maps, lsblk disks and disk temperature helpers', async () => {
    execFileMock
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1048576 524288 524288 50% /data\n'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout:
            'Filesystem Type 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 ext4 1048576 524288 524288 50% /data\n/dev/sdb1 ext4 2097152 1048576 1048576 50% /backup\n'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: JSON.stringify({
            blockdevices: [
              {
                name: 'sda',
                model: 'Samsung',
                serial: 'SER',
                size: '107374182400',
                type: 'disk',
                children: [{ mountpoint: '/data', fstype: 'ext4' }]
              }
            ]
          })
        })
      );

    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/data', '/backup']);

    await expect((service as any).getStorageUsage()).resolves.toEqual({ usedGb: 0.5, totalGb: 1, percent: 50 });
    await expect((service as any).getDfMap()).resolves.toEqual({
      '/data': { sizeGb: 1, usedGb: 0.5, freeGb: 0.5, fsType: 'ext4' },
      '/backup': { sizeGb: 2, usedGb: 1, freeGb: 1, fsType: 'ext4' }
    });

    jest.spyOn(service as any, 'getDfMap').mockResolvedValue({
      '/data': { sizeGb: 1, usedGb: 0.5, freeGb: 0.5, fsType: 'ext4' },
      '/backup': { sizeGb: 2, usedGb: 1, freeGb: 1, fsType: 'ext4' }
    });
    jest.spyOn(service as any, 'getDiskTemp').mockResolvedValue(36);

    const disks = await (service as any).getDiskListWithFallback();
    expect(disks.disks).toEqual([
      expect.objectContaining({
        id: 'sda',
        mount: '/data',
        model: 'Samsung',
        temp: 36,
        health: 'ok'
      }),
      expect.objectContaining({
        mount: '/backup',
        health: 'ok'
      })
    ]);
  });

  it('covers cpu snapshot math and process/filesystem helper branches', async () => {
    jest.spyOn(service as any, 'delay').mockResolvedValue(undefined);
    const cpuAverageSpy = jest.spyOn(service as any, 'cpuAverage');

    cpuAverageSpy
      .mockReturnValueOnce({ idle: 10, total: 20 })
      .mockReturnValueOnce({ idle: 30, total: 60 });
    await expect((service as any).getCpuUsage()).resolves.toBe(50);

    cpuAverageSpy
      .mockReturnValueOnce({ idle: 10, total: 20 })
      .mockReturnValueOnce({ idle: 10, total: 20 });
    await expect((service as any).getCpuUsage()).resolves.toBe(0);

    expect((service as any).parseNumber('12.5')).toBe(12.5);
    expect((service as any).parseNumber(undefined)).toBe(0);
    expect((service as any).parseProcessLine('bad line')).toBeNull();
    expect((service as any).findMountInfo({ name: 'sdb', children: [{ name: 'sdb1', mountpoint: '/backup', fstype: 'ext4' }] })).toEqual({
      mountpoint: '/backup',
      fstype: 'ext4'
    });
    expect((service as any).findMountInfo({ name: 'sdc' })).toBeNull();
    expect((service as any).isVirtualFilesystem('tmpfs', '/run')).toBe(true);
    expect((service as any).isVirtualFilesystem('ext4', '/snap/core')).toBe(true);
    expect((service as any).isVirtualFilesystem('ext4', '/data')).toBe(false);
  });

  it('returns safe fallbacks for docker stats, ping parsing, active sessions and smartctl parsing', async () => {
    execFileMock
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: 'other-container\t123MiB / 2GiB\n'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: 'ping output without metrics'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null) => void) => cb(new Error('ss down')))
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: '194 Temperature_Celsius - - - - - - - not-a-number\n'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null) => void) => cb(new Error('smartctl down')));

    await expect((service as any).getDockerContainerMemoryInfo()).resolves.toBeNull();
    await expect((service as any).getPingStats()).resolves.toBeNull();
    await expect((service as any).getActiveSessions()).resolves.toBe(0);
    await expect((service as any).getDiskTemp('sda')).resolves.toBeNull();
    await expect((service as any).getDiskTemp('sdb')).resolves.toBeNull();
    await expect((service as any).getDiskTemp('')).resolves.toBeNull();
  });

  it('reads linux network samples directly and keeps empty history bounded', async () => {
    jest.spyOn(fs, 'readFile').mockResolvedValue(
      'Inter-|   Receive                                                |  Transmit\n' +
        ' face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n' +
        ' lo: 100 0 0 0 0 0 0 0 100 0 0 0 0 0 0 0\n' +
        'eth0: 200 0 0 0 0 0 0 0 400 0 0 0 0 0 0 0\n'
    );

    const sample = await (service as any).readNetDev();
    expect(sample).toEqual(expect.objectContaining({ rxBytes: 200, txBytes: 400 }));

    const history: number[] = [];
    (service as any).pushHistory(history, Number.NaN, 2);
    (service as any).pushHistory(history, 5, 2);
    (service as any).pushHistory(history, 8, 2);
    expect(history).toEqual([5, 8]);
    expect((service as any).toTrend(8, history)).toEqual({ current: 8, peak: 8, data: [5, 8] });
  });

  it('returns default ports and rejects updates for unknown ports', async () => {
    const createdConfig = {
      ports: undefined,
      save: jest.fn().mockResolvedValue(undefined)
    };
    modelMock.findOne.mockReturnValueOnce({ exec: () => Promise.resolve(null) });
    modelMock.create.mockResolvedValue(createdConfig);

    const ports = await (service as any).getPorts();
    expect(ports).toEqual([]);
    expect(modelMock.create).toHaveBeenCalled();
    expect((service as any).defaultPorts()).toHaveLength(4);

    const existingConfig = { ports: [{ id: 'web', name: 'Web' }], save: jest.fn() };
    modelMock.findOne.mockReturnValueOnce({ exec: () => Promise.resolve(existingConfig) });
    await expect(service.updatePort('missing', { open: false } as any)).rejects.toThrow('Port not found');
  });

  it('covers container memory fallback when docker and cgroup reads are unusable', async () => {
    const fsMod = await import('fs');
    jest.spyOn(service as any, 'getDockerContainerMemoryInfo').mockResolvedValue(null);
    jest.spyOn(fsMod.promises, 'readFile').mockRejectedValue(new Error('missing cgroup'));

    await expect((service as any).getContainerMemoryInfo()).resolves.toEqual({
      usedMb: null,
      limitMb: null,
      usedPercent: null
    });
  });

  it('covers empty docker stats, empty session output and storage/filesystem fallbacks', async () => {
    execFileMock
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: ''
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: ''
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: 'Filesystem 1024-blocks Used Available Capacity Mounted on'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null) => void) =>
        cb(new Error('df failed'))
      );

    await expect((service as any).getDockerContainerMemoryInfo()).resolves.toBeNull();
    await expect((service as any).getActiveSessions()).resolves.toBe(0);
    await expect((service as any).getStorageUsage()).resolves.toEqual({ usedGb: 0, totalGb: 0, percent: 0 });
    await expect(service.getFilesystems()).resolves.toEqual({
      generatedAt: expect.any(String),
      items: [],
      specialMounts: []
    });
  });

  it('covers disk list edge cases when lsblk returns no usable disk entries', async () => {
    jest.spyOn(service as any, 'getDfMap').mockResolvedValue({});
    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/missing']);
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
      cb(null, {
        stdout: JSON.stringify({
          blockdevices: [
            { name: 'loop0', type: 'loop', size: '0' },
            { name: '', type: 'disk', size: '0' }
          ]
        })
      })
    );
    jest.spyOn(service as any, 'getDiskTemp').mockResolvedValue(null);

    const result = await (service as any).getDiskListWithFallback();
    expect(result.disks).toEqual([
      expect.objectContaining({
        id: 'disk-1',
        name: 'Disk 1',
        sizeGb: 0,
        usedGb: 0,
        health: 'ok'
      })
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('covers remaining system fallback helpers and non-empty command output branches', async () => {
    expect((service as any).bytesToGb(Number.NaN)).toBe(0);
    expect((service as any).kbToGb(Number.NaN)).toBe(0);
    expect((service as any).cpuAverage()).toEqual({
      idle: expect.any(Number),
      total: expect.any(Number)
    });
    await expect((service as any).getLoadLabel()).resolves.toMatch(/\d+\.\d \/ \d+\.\d \/ \d+\.\d/);
    await expect((service as any).getUptimeHours()).resolves.toEqual(expect.any(Number));
    expect((service as any).parseNumber(42)).toBe(42);
    expect((service as any).parseProcessLine('abc root NaN NaN NaN NaN NaN cmd')).toBeNull();
    expect((service as any).findMountInfo({ name: 'sdd', children: [{ name: 'sdd1' }] })).toBeNull();

    jest.spyOn(fs, 'readFile').mockRejectedValueOnce(new Error('netdev unavailable'));
    await expect((service as any).readNetDev()).resolves.toBeNull();

    execFileMock
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: 'tcp ESTAB 0 0 127.0.0.1:1 127.0.0.1:2\ntcp ESTAB 0 0 127.0.0.1:3 127.0.0.1:4\n'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null) => void) => cb(new Error('df map failed')))
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: JSON.stringify({ blockdevices: [] })
        })
      );

    await expect((service as any).getActiveSessions()).resolves.toBe(2);
    await expect((service as any).getDfMap()).resolves.toEqual({});
    jest.spyOn(service as any, 'getDfMap').mockResolvedValue({});
    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/missing']);
    const result = await (service as any).getDiskListWithFallback();
    expect(result.disks).toEqual([]);
    expect(result.warnings).toContain('disk usage unavailable');
  });

  it('covers remaining monitoring fallbacks for processes, thermal zones, memory, storage and delay', async () => {
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null) => void) =>
      cb(new Error('ps failed'))
    );
    await expect(service.getProcesses()).resolves.toEqual({
      generatedAt: expect.any(String),
      total: 0,
      items: []
    });

    jest.spyOn(fs, 'readdir').mockResolvedValue(['thermal_zone0'] as any);
    jest.spyOn(fs, 'readFile').mockRejectedValue(new Error('thermal read failed'));
    await expect((service as any).getCpuTemp()).resolves.toBeNull();

    jest.spyOn(service as any, 'getCachedMemoryGb').mockResolvedValue(0.25);
    await expect((service as any).getMemoryInfo()).resolves.toEqual({
      usedGb: expect.any(Number),
      totalGb: expect.any(Number),
      cachedGb: 0.25
    });

    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null) => void) =>
      cb(new Error('df failed'))
    );
    await expect((service as any).getStorageUsage()).resolves.toEqual({ usedGb: 0, totalGb: 0, percent: 0 });

    jest.useFakeTimers();
    try {
      const delayed = (service as any).delay(50);
      jest.advanceTimersByTime(50);
      await expect(delayed).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('handles missing ping stats and zero-sized disks without inflating percentages', async () => {
    jest.spyOn(service as any, 'getCpuUsage').mockResolvedValue(0);
    jest.spyOn(service as any, 'getCpuTemp').mockResolvedValue(null);
    jest.spyOn(service as any, 'getLoadLabel').mockResolvedValue('0.0 / 0.0 / 0.0');
    jest.spyOn(service as any, 'getMemoryInfo').mockResolvedValue({ usedGb: 0, totalGb: 0, cachedGb: 0 });
    jest.spyOn(service as any, 'getContainerMemoryInfo').mockResolvedValue({ usedMb: null, limitMb: null, usedPercent: null });
    jest.spyOn(service as any, 'getUptimeHours').mockResolvedValue(0);
    jest.spyOn(service as any, 'getPingStats').mockResolvedValue(null);
    jest.spyOn(service as any, 'getNetworkSpeed').mockResolvedValue({ downloadMbps: 0, uploadMbps: 0 });
    jest.spyOn(service as any, 'getActiveSessions').mockResolvedValue(0);
    jest.spyOn(service as any, 'getStorageUsage').mockResolvedValue({ usedGb: 0, totalGb: 0, percent: 0 });
    jest.spyOn(service as any, 'getDiskListWithFallback').mockResolvedValue({
      disks: [
        {
          id: 'disk-zero',
          name: 'Disk Zero',
          model: '',
          serial: '',
          mount: '/data',
          fs: 'ext4',
          sizeGb: 0,
          usedGb: 5,
          temp: null,
          health: 'warning'
        }
      ],
      warnings: []
    });
    jest.spyOn(service as any, 'getPorts').mockResolvedValue([]);
    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/data']);

    const summary = await service.getSummary();
    const disks = await service.getDisks();
    const network = await service.getNetwork();

    expect(summary.connection).toEqual(
      expect.objectContaining({
        status: 'offline',
        pingMs: null,
        jitterMs: null,
        availability: 0
      })
    );
    expect(disks.items[0]).toEqual(expect.objectContaining({ percent: 0 }));
    expect(disks.volumes[0]).toEqual(expect.objectContaining({ usedPercent: 0 }));
    expect(network).toEqual(
      expect.objectContaining({
        pingMs: null,
        jitterMs: null,
        loss: null,
        status: 'offline'
      })
    );
  });

  it('parses degraded filesystem rows and helper fallbacks defensively', async () => {
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
      cb(null, {
        stdout: [
          'Filesystem Type 1024-blocks Used Available Capacity Mounted on',
          'short row',
          '/dev/sda1 ext4 bad bad bad x /data'
        ].join('\n')
      })
    );
    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/data']);

    const filesystems = await service.getFilesystems();

    expect(filesystems.items).toEqual([
      {
        device: '/dev/sda1',
        mount: '/data',
        fsType: 'ext4',
        totalGb: 0,
        usedGb: 0,
        freeGb: 0,
        usedPercent: 0
      }
    ]);
    expect(filesystems.specialMounts).toEqual(['/data']);

    expect((service as any).toTrend(5, [])).toEqual({ current: 5, peak: 5, data: [] });
    const history: number[] = [];
    (service as any).pushHistory(history, Number.NaN, 2);
    expect(history).toEqual([0]);
    expect((service as any).parseProcessLine('bad process line')).toBeNull();
  });

  it('covers empty helper branches directly', async () => {
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
      cb(null, {
        stdout: ''
      })
    );
    await expect((service as any).getDockerContainerMemoryInfo()).resolves.toBeNull();

    jest.spyOn(service as any, 'getDockerContainerMemoryInfo').mockResolvedValue(null);
    const fsReadSpy = jest.spyOn(fs, 'readFile').mockResolvedValueOnce('104857600').mockResolvedValueOnce('max');
    await expect((service as any).getContainerMemoryInfo()).resolves.toEqual({
      usedMb: 100,
      limitMb: null,
      usedPercent: null
    });
    fsReadSpy.mockRestore();
  });

  it('covers additional docker, cgroup and cache parser fallbacks directly', async () => {
    execFileMock
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: 'gg-project\nno-tab-entry\n'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: 'gg-project\tbad / 2GiB\n'
        })
      );

    await expect((service as any).getDockerContainerMemoryInfo()).resolves.toBeNull();
    await expect((service as any).getDockerContainerMemoryInfo()).resolves.toBeNull();

    jest.spyOn(service as any, 'getDockerContainerMemoryInfo').mockResolvedValue(null);
    const fsReadSpy = jest.spyOn(fs, 'readFile')
      .mockResolvedValueOnce('not-a-number')
      .mockResolvedValueOnce('209715200')
      .mockRejectedValueOnce(new Error('cgroup v1 unavailable'))
      .mockResolvedValueOnce('MemTotal: 1024 kB\n');

    await expect((service as any).getContainerMemoryInfo()).resolves.toEqual({
      usedMb: null,
      limitMb: null,
      usedPercent: null
    });
    await expect((service as any).getCachedMemoryGb()).resolves.toBe(0);
    fsReadSpy.mockRestore();

    expect((service as any).parseDockerMemoryToBytes(undefined)).toBeNull();
    expect((service as any).parseDockerMemoryToBytes('12')).toBeNull();
    expect((service as any).parseDockerMemoryToBytes('12XB')).toBeNull();
  });

  it('covers remaining summary, docker and thermal guard branches directly', async () => {
    const totalMemSpy = jest.spyOn(require('os'), 'totalmem').mockReturnValue(0);
    const freeMemSpy = jest.spyOn(require('os'), 'freemem').mockReturnValue(0);

    jest.spyOn(service as any, 'getCpuUsage').mockResolvedValue(0);
    jest.spyOn(service as any, 'getCpuTemp').mockResolvedValue(null);
    jest.spyOn(service as any, 'getLoadLabel').mockResolvedValue('0.0 / 0.0 / 0.0');
    jest.spyOn(service as any, 'getMemoryInfo').mockResolvedValue({ usedGb: 0, totalGb: 0, cachedGb: 0 });
    jest.spyOn(service as any, 'getContainerMemoryInfo').mockResolvedValue({ usedMb: null, limitMb: null, usedPercent: null });
    jest.spyOn(service as any, 'getUptimeHours').mockResolvedValue(0);
    jest.spyOn(service as any, 'getPingStats').mockResolvedValue({ avg: 1, jitter: 0, loss: 0 });
    jest.spyOn(service as any, 'getNetworkSpeed').mockResolvedValue({ downloadMbps: 0, uploadMbps: 0 });
    jest.spyOn(service as any, 'getActiveSessions').mockResolvedValue(0);
    jest.spyOn(service as any, 'getStorageUsage').mockResolvedValue({ usedGb: 0, totalGb: 0, percent: 0 });
    jest.spyOn(service as any, 'getDiskListWithFallback').mockResolvedValue({ disks: [], warnings: [] });
    jest.spyOn(service as any, 'getPorts').mockResolvedValue([]);

    const summary = await service.getSummary();
    expect(summary.memory.usedPercent).toBe(0);

    totalMemSpy.mockRestore();
    freeMemSpy.mockRestore();

    const originalPattern = process.env.MONITORING_DOCKER_CONTAINER;
    process.env.MONITORING_DOCKER_CONTAINER = 'project-api';
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
      cb(null, {
        stdout: 'gg-project-api\t512MiB / bad\n'
      })
    );
    await expect((service as any).getDockerContainerMemoryInfo()).resolves.toEqual({
      usedMb: 512,
      limitMb: null,
      usedPercent: null
    });
    process.env.MONITORING_DOCKER_CONTAINER = originalPattern;

    jest.spyOn(fs, 'readdir').mockResolvedValue(['zone-a', 'thermal_zone0'] as any);
    jest.spyOn(fs, 'readFile')
      .mockResolvedValueOnce('gpu')
      .mockResolvedValueOnce('cpu')
      .mockResolvedValueOnce('not-a-number');

    await expect((service as any).getCpuTemp()).resolves.toBeNull();
  });

  it('covers malformed storage and filesystem rows defensively', async () => {
    execFileMock
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 bad bad bad bad /\n'
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: [
            'Filesystem Type 1024-blocks Used Available Capacity Mounted on',
            '/dev/snap squashfs 100 90 10 90% /snap/core',
            '/dev/sda1 ext4 100 50 50 bad /data'
          ].join('\n')
        })
      );
    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/data']);

    await expect((service as any).getStorageUsage()).resolves.toEqual({
      usedGb: 0,
      totalGb: 0,
      percent: 0
    });
    await expect(service.getFilesystems()).resolves.toEqual({
      generatedAt: expect.any(String),
      items: [
        {
          device: '/dev/sda1',
          mount: '/data',
          fsType: 'ext4',
          totalGb: 0,
          usedGb: 0,
          freeGb: 0,
          usedPercent: 0
        }
      ],
      specialMounts: ['/data']
    });
  });

  it('covers remaining monitoring helper fallbacks directly', async () => {
    const fsMod = await import('fs');

    expect((service as any).parseDockerMemoryToBytes('.GiB')).toBeNull();
    expect((service as any).isVirtualFilesystem(undefined, '/data')).toBe(false);

    const originalStorageRoot = appConfig.storageRoot;
    appConfig.storageRoot = undefined as any;
    expect((service as any).requiredMounts()).toEqual(expect.arrayContaining(['/', '/data']));
    appConfig.storageRoot = originalStorageRoot;

    jest.spyOn(fs, 'readdir').mockResolvedValue(['zone-a'] as any);
    await expect((service as any).getCpuTemp()).resolves.toBeNull();

    jest.spyOn(fs, 'readFile').mockResolvedValue(
      'Inter-|   Receive                                                |  Transmit\n' +
        ' face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n' +
        'eth0 no-colon data here\n' +
        'eth1: 1 2 3\n' +
        'eth2: bad 0 0 0 0 0 0 0 bad 0\n'
    );
    await expect((service as any).readNetDev()).resolves.toEqual(expect.objectContaining({ rxBytes: 0, txBytes: 0 }));

    execFileMock
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: JSON.stringify({})
        })
      )
      .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
        cb(null, {
          stdout: [
            'Filesystem Type 1024-blocks Used Available Capacity Mounted on',
            '/dev/sda1 ext4 100 50 50 50%'
          ].join('\n')
        })
      );
    const emptyResult = await (service as any).getDiskListWithFallback();
    expect(emptyResult.disks).toEqual([]);
    expect(emptyResult.warnings).toContain('disk usage unavailable');

    jest.spyOn(service as any, 'getDfMap').mockResolvedValue({
      '/data': { sizeGb: 0, usedGb: 5, freeGb: 0, fsType: 'ext4' }
    });
    jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['', '/data']);
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
      cb(null, {
        stdout: JSON.stringify({})
      })
    );
    await expect((service as any).getDiskListWithFallback()).resolves.toEqual({
      disks: [
        expect.objectContaining({
          id: 'mount-_data',
          mount: '/data',
          health: 'ok'
        })
      ],
      warnings: []
    });
  });

  it('returns null container memory on non-linux systems', async () => {
    jest.doMock('os', () => ({
      ...jest.requireActual('os'),
      platform: jest.fn(() => 'darwin')
    }));

    try {
      await jest.isolateModulesAsync(async () => {
        const { MonitoringService: IsolatedMonitoringService } = await import('./monitoring.service');
        const isolatedService = new IsolatedMonitoringService(modelMock as any);
        jest.spyOn(isolatedService as any, 'getDockerContainerMemoryInfo').mockResolvedValue(null);

        await expect((isolatedService as any).getContainerMemoryInfo()).resolves.toEqual({
          usedMb: null,
          limitMb: null,
          usedPercent: null
        });
      });
    } finally {
      jest.dontMock('os');
    }
  });

  it('covers cgroup v1 fallback directly in isolation', async () => {
    const fsMod = await import('fs');
    jest.spyOn(service as any, 'getDockerContainerMemoryInfo').mockResolvedValue(null);
    const readSpy = jest.spyOn(fsMod.promises, 'readFile').mockImplementation(async (target: any) => {
      const value = String(target);
      if (value.endsWith('/memory.current')) {
        throw new Error('cgroup v2 unavailable');
      }
      if (value.endsWith('/memory.usage_in_bytes')) {
        return '104857600' as any;
      }
      if (value.endsWith('/memory.limit_in_bytes')) {
        return '209715200' as any;
      }
      throw new Error(`unexpected path ${value}`);
    });

    await expect((service as any).getContainerMemoryInfo()).resolves.toEqual({
      usedMb: 100,
      limitMb: 200,
      usedPercent: 50
    });

    readSpy.mockRestore();
  });

  it('returns other linux-only helpers as null on non-linux systems', async () => {
    jest.doMock('os', () => ({
      ...jest.requireActual('os'),
      platform: jest.fn(() => 'darwin')
    }));

    try {
      await jest.isolateModulesAsync(async () => {
        const { MonitoringService: IsolatedMonitoringService } = await import('./monitoring.service');
        const isolatedService = new IsolatedMonitoringService(modelMock as any);

        await expect((isolatedService as any).getCpuTemp()).resolves.toBeNull();
        await expect((isolatedService as any).getCachedMemoryGb()).resolves.toBe(0);
        await expect((isolatedService as any).readNetDev()).resolves.toBeNull();
      });
    } finally {
      jest.dontMock('os');
    }
  });

  it('falls back to the root mount when the default storage volume has no mount path', async () => {
    jest.doMock('../common/storage-volumes', () => ({
      getDefaultStorageVolume: () => ({ mountPath: '' })
    }));

    try {
      await jest.isolateModulesAsync(async () => {
        const { MonitoringService: IsolatedMonitoringService } = await import('./monitoring.service');
        const isolatedService = new IsolatedMonitoringService(modelMock as any);

        execFileMock.mockImplementationOnce((_cmd: string, args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) => {
          expect(args).toEqual(['-kP', '/']);
          cb(null, {
            stdout: 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1048576 524288 524288 50% /\n'
          });
        });

        await expect((isolatedService as any).getStorageUsage()).resolves.toEqual({
          usedGb: 0.5,
          totalGb: 1,
          percent: 50
        });
      });
    } finally {
      jest.dontMock('../common/storage-volumes');
    }
  });

  it('covers an empty container pattern and a missing second network sample', async () => {
    const originalPattern = process.env.MONITORING_DOCKER_CONTAINER;
    process.env.MONITORING_DOCKER_CONTAINER = '   ';
    await expect((service as any).getDockerContainerMemoryInfo()).resolves.toBeNull();
    if (originalPattern === undefined) {
      delete process.env.MONITORING_DOCKER_CONTAINER;
    } else {
      process.env.MONITORING_DOCKER_CONTAINER = originalPattern;
    }

    jest.spyOn(service as any, 'readNetDev')
      .mockResolvedValueOnce({ rxBytes: 1000, txBytes: 500, ts: 1000 })
      .mockResolvedValueOnce(null);
    jest.spyOn(service as any, 'delay').mockResolvedValue(undefined);

    await expect((service as any).getNetworkSpeed()).resolves.toEqual({ downloadMbps: 0, uploadMbps: 0 });
  });

  it('covers malformed netdev rows, root mount fallback and direct helper defaults', async () => {
    const originalStorageRoot = appConfig.storageRoot;
    appConfig.storageRoot = ' /srv/storage ';

    try {
      const readFileSpy = jest.spyOn(fs, 'readFile').mockResolvedValue(
        'Inter-|   Receive                                                |  Transmit\n' +
          ' face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n' +
          'eth0 200 0 0 0 0 0 0 0 400 0 0 0 0 0 0 0\n' +
          'eth1: 1 2 3\n' +
          'eth2: bad 0 0 0 0 0 0 0 bad\n'
      );

      await expect((service as any).readNetDev()).resolves.toEqual(expect.objectContaining({ rxBytes: 0, txBytes: 0 }));
      readFileSpy.mockRestore();

      expect((service as any).findMountInfo({ name: 'sda', mountpoint: '/', fstype: undefined })).toEqual({
        mountpoint: '/',
        fstype: ''
      });
      expect((service as any).parseProcessLine('123 root NaN NaN NaN NaN NaN cmd')).toEqual({
        pid: 123,
        user: 'root',
        cpuPercent: 0,
        memPercent: 0,
        rssMb: 0,
        vszMb: 0,
        elapsedSec: null,
        command: 'cmd'
      });
      expect((service as any).requiredMounts()).toEqual(expect.arrayContaining(['/srv/storage']));

      execFileMock
        .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
          cb(null, {
            stdout: [
              'Filesystem Type 1024-blocks Used Available Capacity Mounted on',
              '/dev/sda1 ext4 100 40 60 40%'
            ].join('\n')
          })
        )
        .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
          cb(null, {
            stdout: JSON.stringify({ blockdevices: [] })
          })
        )
        .mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
          cb(null, {
            stdout: '194 Temperature_Celsius - - - - - - - 37\n'
          })
        );

      await expect((service as any).getDfMap()).resolves.toEqual({});
      jest.spyOn(service as any, 'getDfMap').mockResolvedValue({
        '/': { sizeGb: 10, usedGb: 6, freeGb: 4, fsType: 'ext4' }
      });
      jest.spyOn(service as any, 'requiredMounts').mockReturnValue(['/']);

      await expect((service as any).getDiskListWithFallback()).resolves.toEqual({
        disks: [
          expect.objectContaining({
            id: 'mount-_',
            name: 'Root FS',
            mount: '/',
            fs: 'ext4',
            sizeGb: 10,
            usedGb: 6,
            temp: null,
            health: 'ok'
          })
        ],
        warnings: []
      });
      await expect((service as any).getDiskTemp('sda')).resolves.toBe(37);
    } finally {
      appConfig.storageRoot = originalStorageRoot;
    }
  });

  it('covers remaining parser and virtual filesystem guards cheaply', async () => {
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], cb: (err: Error | null, result?: { stdout: string }) => void) =>
      cb(null, {
        stdout: [
          'Filesystem Type 1024-blocks Used Available Capacity Mounted on',
          '/dev/sda1 ext4 100 50 50 50%'
        ].join('\n')
      })
    );

    await expect((service as any).getDfMap()).resolves.toEqual({});
    expect((service as any).isVirtualFilesystem('cgroup2', '/sys/fs/cgroup')).toBe(true);
    expect((service as any).parseProcessLine('pid root 1 2 3 4 5 cmd')).toBeNull();
  });
});
