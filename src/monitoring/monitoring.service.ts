import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as os from 'os';
import { promises as fs } from 'fs';
import { appConfig } from '../common/config';
import { getDefaultStorageVolume } from '../common/storage-volumes';
import {
  MonitoringConfig,
  MonitoringConfigDocument,
  MonitoringPort,
  MonitoringPortProtocol,
  MonitoringPortScope
} from './schemas/monitoring-config.schema';
import { UpdateMonitoringPortDto } from './dto/update-port.dto';

const execFileAsync = promisify(execFile);

type ConnectionStatus = 'online' | 'degraded' | 'offline';
type HealthStatus = 'ok' | 'warning' | 'critical';

type TrendSeries = {
  current: number;
  peak: number;
  data: number[];
};

type MonitoringDisk = {
  id: string;
  name: string;
  model: string;
  serial: string;
  mount: string;
  fs: string;
  sizeGb: number;
  usedGb: number;
  temp: number | null;
  health: HealthStatus;
};

type MonitoringDiskListItem = {
  id: string;
  name: string;
  mount: string;
  fs: string;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  percent: number;
  model: string;
  serial: string;
  temp: number | null;
  health: HealthStatus;
};

type MonitoringDiskVolume = {
  name: string;
  mount: string;
  fsType: string;
  total: number;
  used: number;
  free: number;
  usedPercent: number;
};

type MonitoringDisksResponse = {
  generatedAt: string;
  items: MonitoringDiskListItem[];
  warnings: string[];
  volumes: MonitoringDiskVolume[];
  specialMounts: MonitoringDiskVolume[];
};

type MonitoringNetworkResponse = {
  generatedAt: string;
  status: ConnectionStatus;
  pingMs: number | null;
  jitterMs: number | null;
  loss: number | null;
  sessions: number;
  downloadMbps: number;
  uploadMbps: number;
};

type MonitoringHealthResponse = {
  status: 'ok';
  time: string;
  hostname: string;
  uptimeSec: number;
};

type MonitoringProcessItem = {
  pid: number;
  user: string;
  cpuPercent: number;
  memPercent: number;
  rssMb: number;
  vszMb: number;
  elapsedSec: number | null;
  command: string;
};

type MonitoringProcessesResponse = {
  generatedAt: string;
  total: number;
  items: MonitoringProcessItem[];
};

type MonitoringFilesystemItem = {
  device: string;
  mount: string;
  fsType: string;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usedPercent: number;
};

type MonitoringFilesystemsResponse = {
  generatedAt: string;
  items: MonitoringFilesystemItem[];
  specialMounts: string[];
};

type MonitoringSummary = {
  generatedAt: string;
  hostname: string;
  platform: string;
  uptimeSec: number;
  nodeVersion: string;
  time: string;
  host: {
    hostname: string;
    platform: string;
    nodeVersion: string;
  };
  connection: {
    status: ConnectionStatus;
    pingMs: number | null;
    latencyMs: number | null;
    jitterMs: number | null;
    availability: number | null;
    uptimeHours: number;
    history: number[];
  };
  network: {
    download: TrendSeries;
    upload: TrendSeries;
    sessions: number;
    loss: number | null;
  };
  cpu: {
    cores: number;
    load1: number;
    load5: number;
    load15: number;
    usage: number;
    temp: number | null;
    load: string;
    history: number[];
  };
  memory: {
    total: number;
    used: number;
    free: number;
    usedPercent: number;
  };
  ram: {
    usedGb: number;
    totalGb: number;
    cachedGb: number;
  };
  runtime: {
    processRssMb: number;
    processHeapUsedMb: number;
    containerUsedMb: number | null;
    containerLimitMb: number | null;
    containerUsedPercent: number | null;
  };
  storage: {
    usedGb: number;
    totalGb: number;
    iops: number | null;
    history: number[];
    disks: MonitoringDisk[];
  };
  ports: MonitoringPort[];
};

type NetSample = { rxBytes: number; txBytes: number; ts: number };

type LsblkDevice = {
  name: string;
  model?: string;
  serial?: string;
  size?: string | number;
  mountpoint?: string | null;
  fstype?: string | null;
  type?: string;
  children?: LsblkDevice[];
};

type LsblkResponse = { blockdevices?: LsblkDevice[] };

type DfUsage = { sizeGb: number; usedGb: number; freeGb: number; fsType: string };

@Injectable()
export class MonitoringService {
  private readonly historyLimit = 200;

  private history = {
    connection: [] as number[],
    download: [] as number[],
    upload: [] as number[],
    cpu: [] as number[],
    storage: [] as number[]
  };

  constructor(@InjectModel(MonitoringConfig.name) private readonly configModel: Model<MonitoringConfigDocument>) {}

  async getSummary(): Promise<MonitoringSummary> {
    const generatedAt = new Date();
    const generatedAtIso = generatedAt.toISOString();
    const host = {
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      nodeVersion: process.version
    };
    const [load1, load5, load15] = os.loadavg();
    const uptimeSec = Math.floor(os.uptime());
    const totalMemoryBytes = os.totalmem();
    const freeMemoryBytes = os.freemem();
    const usedMemoryBytes = Math.max(0, totalMemoryBytes - freeMemoryBytes);
    const usedMemoryPercent = totalMemoryBytes
      ? Number(((usedMemoryBytes / totalMemoryBytes) * 100).toFixed(2))
      : 0;

    const [
      cpuUsage,
      cpuTemp,
      loadLabel,
      ramInfo,
      containerMemoryInfo,
      uptimeHours,
      pingStats,
      networkSpeed,
      sessions,
      storageUsage,
      disksResult,
      ports
    ] = await Promise.all([
      this.getCpuUsage(),
      this.getCpuTemp(),
      this.getLoadLabel(),
      this.getMemoryInfo(),
      this.getContainerMemoryInfo(),
      this.getUptimeHours(),
      this.getPingStats(),
      this.getNetworkSpeed(),
      this.getActiveSessions(),
      this.getStorageUsage(),
      this.getDiskListWithFallback(),
      this.getPorts()
    ]);
    const disks = disksResult.disks;

    const pingMs = pingStats?.avg ?? null;
    const jitterMs = pingStats?.jitter ?? null;
    const loss = pingStats?.loss ?? null;
    const availability = loss === null ? 0 : Math.max(0, 100 - loss);

    const status = this.resolveConnectionStatus(pingStats);

    this.pushHistory(this.history.connection, availability ?? 0);
    this.pushHistory(this.history.download, networkSpeed.downloadMbps);
    this.pushHistory(this.history.upload, networkSpeed.uploadMbps);
    this.pushHistory(this.history.cpu, cpuUsage);
    this.pushHistory(this.history.storage, storageUsage.percent);

    return {
      generatedAt: generatedAtIso,
      hostname: host.hostname,
      platform: host.platform,
      uptimeSec,
      nodeVersion: host.nodeVersion,
      time: generatedAtIso,
      host,
      connection: {
        status,
        pingMs,
        latencyMs: pingMs,
        jitterMs,
        availability,
        uptimeHours,
        history: [...this.history.connection]
      },
      network: {
        download: this.toTrend(networkSpeed.downloadMbps, this.history.download),
        upload: this.toTrend(networkSpeed.uploadMbps, this.history.upload),
        sessions,
        loss
      },
      cpu: {
        cores: os.cpus().length,
        load1: Number(load1.toFixed(2)),
        load5: Number(load5.toFixed(2)),
        load15: Number(load15.toFixed(2)),
        usage: cpuUsage,
        temp: cpuTemp,
        load: loadLabel,
        history: [...this.history.cpu]
      },
      memory: {
        total: totalMemoryBytes,
        used: usedMemoryBytes,
        free: freeMemoryBytes,
        usedPercent: usedMemoryPercent
      },
      ram: ramInfo,
      runtime: {
        processRssMb: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1)),
        processHeapUsedMb: Number((process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1)),
        containerUsedMb: containerMemoryInfo.usedMb,
        containerLimitMb: containerMemoryInfo.limitMb,
        containerUsedPercent: containerMemoryInfo.usedPercent
      },
      storage: {
        usedGb: storageUsage.usedGb,
        totalGb: storageUsage.totalGb,
        iops: null,
        history: [...this.history.storage],
        disks
      },
      ports
    };
  }

  async getDisks(): Promise<MonitoringDisksResponse> {
    const result = await this.getDiskListWithFallback();
    const mounts = new Set(this.requiredMounts());
    const volumes: MonitoringDiskVolume[] = result.disks.map((disk) => {
      const total = disk.sizeGb;
      const used = disk.usedGb;
      const free = Math.max(0, Number((total - used).toFixed(2)));
      const usedPercent = total ? Math.round((used / total) * 100) : 0;
      return {
        name: disk.name,
        mount: disk.mount,
        fsType: disk.fs,
        total,
        used,
        free,
        usedPercent
      };
    });
    const specialMounts = volumes.filter((volume) => volume.mount && mounts.has(volume.mount));
    return {
      generatedAt: new Date().toISOString(),
      items: result.disks.map((disk) => {
        const totalGb = disk.sizeGb;
        const usedGb = disk.usedGb;
        const freeGb = Math.max(0, Number((totalGb - usedGb).toFixed(2)));
        const percent = totalGb ? Math.round((usedGb / totalGb) * 100) : 0;
        return {
          id: disk.id,
          name: disk.name,
          mount: disk.mount,
          fs: disk.fs,
          totalGb,
          usedGb,
          freeGb,
          percent,
          model: disk.model,
          serial: disk.serial,
          temp: disk.temp,
          health: disk.health
        };
      }),
      warnings: result.warnings,
      volumes,
      specialMounts
    };
  }

  async getNetwork(): Promise<MonitoringNetworkResponse> {
    const [pingStats, networkSpeed, sessions] = await Promise.all([
      this.getPingStats(),
      this.getNetworkSpeed(),
      this.getActiveSessions()
    ]);

    return {
      generatedAt: new Date().toISOString(),
      status: this.resolveConnectionStatus(pingStats),
      pingMs: pingStats?.avg ?? null,
      jitterMs: pingStats?.jitter ?? null,
      loss: pingStats?.loss ?? null,
      sessions,
      downloadMbps: networkSpeed.downloadMbps,
      uploadMbps: networkSpeed.uploadMbps
    };
  }

  async getHealth(): Promise<MonitoringHealthResponse> {
    return {
      status: 'ok',
      time: new Date().toISOString(),
      hostname: os.hostname(),
      uptimeSec: Math.floor(os.uptime())
    };
  }

  async getProcesses(limit = 80): Promise<MonitoringProcessesResponse> {
    const generatedAt = new Date().toISOString();
    try {
      const { stdout } = await execFileAsync('ps', [
        '-eo',
        'pid=,user=,pcpu=,pmem=,rss=,vsz=,etimes=,comm=',
        '--sort=-pcpu'
      ]);

      const items = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => this.parseProcessLine(line))
        .filter((item): item is MonitoringProcessItem => item !== null)
        .slice(0, Math.max(1, limit));

      return {
        generatedAt,
        total: items.length,
        items
      };
    } catch {
      return {
        generatedAt,
        total: 0,
        items: []
      };
    }
  }

  async getFilesystems(): Promise<MonitoringFilesystemsResponse> {
    const generatedAt = new Date().toISOString();
    const required = this.requiredMounts();
    try {
      const { stdout } = await execFileAsync('df', ['-kPT']);
      const lines = stdout.trim().split('\n').slice(1);
      const items: MonitoringFilesystemItem[] = [];

      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 7) continue;

        const device = parts[0] || '';
        const fsType = parts[1] || '';
        const sizeKb = parseInt(parts[2], 10) || 0;
        const usedKb = parseInt(parts[3], 10) || 0;
        const freeKb = parseInt(parts[4], 10) || 0;
        const usedPercentRaw = parseInt((parts[5] || '').replace('%', ''), 10);
        const mount = parts.slice(6).join(' ');

        if (!mount || this.isVirtualFilesystem(fsType, mount)) continue;

        const totalGb = this.kbToGb(sizeKb);
        const usedGb = this.kbToGb(usedKb);
        const freeGb = this.kbToGb(freeKb);
        const fallbackPercent = totalGb ? Math.round((usedGb / totalGb) * 100) : 0;
        const usedPercent = Number.isFinite(usedPercentRaw) ? usedPercentRaw : fallbackPercent;

        items.push({
          device,
          mount,
          fsType,
          totalGb,
          usedGb,
          freeGb,
          usedPercent
        });
      }

      items.sort((a, b) => a.mount.localeCompare(b.mount));
      return {
        generatedAt,
        items,
        specialMounts: required.filter((mount) => items.some((item) => item.mount === mount))
      };
    } catch {
      return {
        generatedAt,
        items: [],
        specialMounts: []
      };
    }
  }

  async updatePort(id: string, patch: UpdateMonitoringPortDto) {
    const config = await this.getOrCreateConfig();
    const idx = config.ports.findIndex((port) => port.id === id);
    if (idx === -1) throw new NotFoundException('Port not found');
    const current = config.ports[idx];
    const updated: MonitoringPort = {
      ...current,
      ...patch
    };
    config.ports[idx] = updated;
    await config.save();
    return updated;
  }

  private async getPorts(): Promise<MonitoringPort[]> {
    const config = await this.getOrCreateConfig();
    return config.ports ?? [];
  }

  private async getOrCreateConfig(): Promise<MonitoringConfigDocument> {
    const existing = await this.configModel.findOne({ key: 'default' }).exec();
    if (existing) return existing;
    const created = await this.configModel.create({ key: 'default', ports: this.defaultPorts() });
    return created;
  }

  private defaultPorts(): MonitoringPort[] {
    return [
      {
        id: 'web',
        name: 'Console Web',
        description: 'Interface principale',
        port: 4200,
        protocol: 'TCP',
        open: true,
        scope: 'WAN'
      },
      {
        id: 'api',
        name: 'API',
        description: 'Accès services',
        port: 3000,
        protocol: 'TCP',
        open: true,
        scope: 'LAN'
      },
      {
        id: 'smb',
        name: 'SMB / CIFS',
        description: 'Partage NAS',
        port: 445,
        protocol: 'TCP',
        open: true,
        scope: 'LAN'
      },
      {
        id: 'ssh',
        name: 'SSH',
        description: 'Maintenance',
        port: 22,
        protocol: 'TCP',
        open: false,
        scope: 'LAN'
      }
    ];
  }

  private resolveConnectionStatus(ping: { avg: number; jitter: number; loss: number } | null): ConnectionStatus {
    if (!ping) return 'offline';
    if (ping.loss >= 10 || ping.avg >= 150) return 'degraded';
    return 'online';
  }

  private toTrend(current: number, data: number[]): TrendSeries {
    const peak = data.length ? Math.max(...data) : current;
    return { current, peak, data };
  }

  private pushHistory(target: number[], value: number, limit = this.historyLimit) {
    target.push(Number.isFinite(value) ? value : 0);
    while (target.length > limit) target.shift();
  }

  private bytesToGb(bytes: number) {
    return Number.isFinite(bytes) ? Number((bytes / 1024 / 1024 / 1024).toFixed(2)) : 0;
  }

  private kbToGb(kb: number) {
    return Number.isFinite(kb) ? Number((kb / 1024 / 1024).toFixed(2)) : 0;
  }

  private async getCpuUsage(): Promise<number> {
    const start = this.cpuAverage();
    await this.delay(120);
    const end = this.cpuAverage();
    const idle = end.idle - start.idle;
    const total = end.total - start.total;
    if (!total) return 0;
    return Math.round((1 - idle / total) * 100);
  }

  private cpuAverage() {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      idle += cpu.times.idle;
      total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
    }
    return { idle, total };
  }

  private async getCpuTemp(): Promise<number | null> {
    if (os.platform() !== 'linux') return null;
    try {
      const zones = await fs.readdir('/sys/class/thermal');
      for (const zone of zones) {
        if (!zone.startsWith('thermal_zone')) continue;
        const typePath = `/sys/class/thermal/${zone}/type`;
        const tempPath = `/sys/class/thermal/${zone}/temp`;
        try {
          const type = (await fs.readFile(typePath, 'utf8')).trim().toLowerCase();
          if (!type.includes('cpu') && !type.includes('x86')) continue;
          const raw = await fs.readFile(tempPath, 'utf8');
          const value = parseFloat(raw.trim());
          if (Number.isFinite(value)) return Math.round(value / 1000);
        } catch {
          continue;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  private async getLoadLabel(): Promise<string> {
    const [one, five, fifteen] = os.loadavg();
    return `${one.toFixed(1)} / ${five.toFixed(1)} / ${fifteen.toFixed(1)}`;
  }

  private async getMemoryInfo(): Promise<{ usedGb: number; totalGb: number; cachedGb: number }> {
    const total = os.totalmem();
    const free = os.freemem();
    const used = total - free;
    const cached = await this.getCachedMemoryGb();
    return {
      usedGb: this.bytesToGb(used),
      totalGb: this.bytesToGb(total),
      cachedGb: cached
    };
  }

  private async getContainerMemoryInfo(): Promise<{ usedMb: number | null; limitMb: number | null; usedPercent: number | null }> {
    const dockerInfo = await this.getDockerContainerMemoryInfo();
    if (dockerInfo) {
      return dockerInfo;
    }

    if (os.platform() !== 'linux') {
      return { usedMb: null, limitMb: null, usedPercent: null };
    }

    const tryRead = async (usedPath: string, limitPath: string) => {
      try {
        const usedRaw = (await fs.readFile(usedPath, 'utf8')).trim();
        const limitRaw = (await fs.readFile(limitPath, 'utf8')).trim();
        const usedBytes = Number.parseInt(usedRaw, 10);
        const parsedLimit = limitRaw === 'max' ? Number.NaN : Number.parseInt(limitRaw, 10);
        if (!Number.isFinite(usedBytes)) return null;
        const usedMb = Number((usedBytes / 1024 / 1024).toFixed(1));
        const limitMb = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Number((parsedLimit / 1024 / 1024).toFixed(1)) : null;
        const usedPercent = limitMb && limitMb > 0 ? Number(((usedMb / limitMb) * 100).toFixed(1)) : null;
        return { usedMb, limitMb, usedPercent };
      } catch {
        return null;
      }
    };

    const cgroupV2 = await tryRead('/sys/fs/cgroup/memory.current', '/sys/fs/cgroup/memory.max');
    if (cgroupV2) return cgroupV2;

    const cgroupV1 = await tryRead('/sys/fs/cgroup/memory/memory.usage_in_bytes', '/sys/fs/cgroup/memory/memory.limit_in_bytes');
    if (cgroupV1) return cgroupV1;

    return { usedMb: null, limitMb: null, usedPercent: null };
  }

  private async getDockerContainerMemoryInfo(): Promise<{ usedMb: number | null; limitMb: number | null; usedPercent: number | null } | null> {
    const containerPattern = (process.env.MONITORING_DOCKER_CONTAINER || 'gg-project').trim().toLowerCase();
    if (!containerPattern) return null;
    try {
      const { stdout } = await execFileAsync('docker', ['stats', '--no-stream', '--format', '{{.Name}}\t{{.MemUsage}}']);
      const lines = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      if (!lines.length) return null;

      const entries = lines
        .map((line) => {
          const [nameRaw, memRaw] = line.split('\t');
          return { name: (nameRaw || '').trim(), mem: (memRaw || '').trim() };
        })
        .filter((entry) => entry.name && entry.mem && entry.mem.includes('/'));

      if (!entries.length) return null;

      const exact = entries.find((entry) => entry.name.toLowerCase() === containerPattern);
      const partial = entries.find((entry) => entry.name.toLowerCase().includes(containerPattern));
      const target = exact || partial;
      if (!target) return null;

      const [usedRaw, limitRaw] = target.mem.split('/').map((part) => part.trim());
      const usedBytes = this.parseDockerMemoryToBytes(usedRaw);
      const limitBytes = this.parseDockerMemoryToBytes(limitRaw);
      if (usedBytes === null) return null;

      const usedMb = Number((usedBytes / 1024 / 1024).toFixed(1));
      const limitMb = limitBytes && Number.isFinite(limitBytes) && limitBytes > 0
        ? Number((limitBytes / 1024 / 1024).toFixed(1))
        : null;
      const usedPercent = limitMb && limitMb > 0
        ? Number(((usedMb / limitMb) * 100).toFixed(1))
        : null;

      return { usedMb, limitMb, usedPercent };
    } catch {
      return null;
    }
  }

  private parseDockerMemoryToBytes(raw: string | undefined): number | null {
    if (!raw) return null;
    const cleaned = raw.replace(/,/g, '').trim();
    const match = cleaned.match(/^([\d.]+)\s*([a-zA-Z]+)$/);
    if (!match) return null;
    const value = Number.parseFloat(match[1]);
    if (!Number.isFinite(value)) return null;
    const unit = match[2].toLowerCase();
    const multipliers: Record<string, number> = {
      b: 1,
      kb: 1000,
      mb: 1000 ** 2,
      gb: 1000 ** 3,
      tb: 1000 ** 4,
      kib: 1024,
      mib: 1024 ** 2,
      gib: 1024 ** 3,
      tib: 1024 ** 4
    };
    const multiplier = multipliers[unit];
    if (!multiplier) return null;
    return value * multiplier;
  }

  private async getCachedMemoryGb(): Promise<number> {
    if (os.platform() !== 'linux') return 0;
    try {
      const raw = await fs.readFile('/proc/meminfo', 'utf8');
      const match = raw.match(/^Cached:\s+(\d+) kB/m);
      if (!match) return 0;
      const kb = parseInt(match[1], 10);
      return this.kbToGb(kb);
    } catch {
      return 0;
    }
  }

  private async getUptimeHours(): Promise<number> {
    return Math.floor(os.uptime() / 3600);
  }

  private async getPingStats(): Promise<{ avg: number; jitter: number; loss: number } | null> {
    try {
      const host = process.env.MONITORING_PING_HOST ?? '1.1.1.1';
      const { stdout } = await execFileAsync('ping', ['-c', '3', '-W', '1', host]);
      const lossMatch = stdout.match(/(\d+(?:\.\d+)?)% packet loss/);
      const rttMatch = stdout.match(/=\s*([\d.]+)\/([\d.]+)\/([\d.]+)\/([\d.]+)/);
      if (!lossMatch || !rttMatch) return null;
      return {
        avg: parseFloat(rttMatch[2]),
        jitter: parseFloat(rttMatch[4]),
        loss: parseFloat(lossMatch[1])
      };
    } catch {
      return null;
    }
  }

  private async getNetworkSpeed(): Promise<{ downloadMbps: number; uploadMbps: number }> {
    const first = await this.readNetDev();
    if (!first) return { downloadMbps: 0, uploadMbps: 0 };
    await this.delay(400);
    const second = await this.readNetDev();
    if (!second) return { downloadMbps: 0, uploadMbps: 0 };
    const elapsed = Math.max(0.4, (second.ts - first.ts) / 1000);
    const downloadMbps = ((second.rxBytes - first.rxBytes) * 8) / 1_000_000 / elapsed;
    const uploadMbps = ((second.txBytes - first.txBytes) * 8) / 1_000_000 / elapsed;
    return {
      downloadMbps: Math.max(0, Number(downloadMbps.toFixed(1))),
      uploadMbps: Math.max(0, Number(uploadMbps.toFixed(1)))
    };
  }

  private async readNetDev(): Promise<NetSample | null> {
    if (os.platform() !== 'linux') return null;
    try {
      const raw = await fs.readFile('/proc/net/dev', 'utf8');
      const lines = raw.split('\n').slice(2);
      let rx = 0;
      let tx = 0;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const [ifacePart, dataPart] = trimmed.split(':');
        if (!dataPart) continue;
        const iface = ifacePart.trim();
        if (!iface || iface === 'lo') continue;
        const fields = dataPart.trim().split(/\s+/);
        if (fields.length < 9) continue;
        rx += parseInt(fields[0], 10) || 0;
        tx += parseInt(fields[8], 10) || 0;
      }
      return { rxBytes: rx, txBytes: tx, ts: Date.now() };
    } catch {
      return null;
    }
  }

  private async getActiveSessions(): Promise<number> {
    try {
      const { stdout } = await execFileAsync('ss', ['-Htan', 'state', 'established']);
      const trimmed = stdout.trim();
      if (!trimmed) return 0;
      return trimmed.split('\n').length;
    } catch {
      return 0;
    }
  }

  private async getStorageUsage(): Promise<{ usedGb: number; totalGb: number; percent: number }> {
    const path = getDefaultStorageVolume().mountPath || '/';
    try {
      const { stdout } = await execFileAsync('df', ['-kP', path]);
      const lines = stdout.trim().split('\n');
      if (lines.length < 2) return { usedGb: 0, totalGb: 0, percent: 0 };
      const parts = lines[1].trim().split(/\s+/);
      const sizeKb = parseInt(parts[1], 10) || 0;
      const usedKb = parseInt(parts[2], 10) || 0;
      const totalGb = this.kbToGb(sizeKb);
      const usedGb = this.kbToGb(usedKb);
      const percent = totalGb ? Math.round((usedGb / totalGb) * 100) : 0;
      return { usedGb, totalGb, percent };
    } catch {
      return { usedGb: 0, totalGb: 0, percent: 0 };
    }
  }

  private async getDiskListWithFallback(): Promise<{ disks: MonitoringDisk[]; warnings: string[] }> {
    const dfMap = await this.getDfMap();
    const warnings: string[] = [];
    const disks: MonitoringDisk[] = [];

    try {
      const { stdout } = await execFileAsync('lsblk', [
        '-J',
        '-b',
        '-o',
        'NAME,MODEL,SERIAL,SIZE,MOUNTPOINT,FSTYPE,TYPE'
      ]);
      const parsed = JSON.parse(stdout) as LsblkResponse;
      const devices = parsed.blockdevices ?? [];
      let index = 1;
      for (const device of devices) {
        if (device.type !== 'disk') continue;
        const mountInfo = this.findMountInfo(device);
        const mount = mountInfo?.mountpoint ?? '';
        const usage = mount ? dfMap[mount] : undefined;
        const sizeGb = this.bytesToGb(this.parseNumber(device.size)) || usage?.sizeGb || 0;
        const usedGb = usage?.usedGb ?? 0;
        const usedPercent = sizeGb ? Math.round((usedGb / sizeGb) * 100) : 0;
        const temp = await this.getDiskTemp(device.name);
        disks.push({
          id: device.name || `disk-${index}`,
          name: `Disk ${index}`,
          model: device.model ?? '',
          serial: device.serial ?? '',
          mount,
          fs: mountInfo?.fstype || usage?.fsType || '',
          sizeGb,
          usedGb,
          temp,
          health: this.healthFromPercent(usedPercent)
        });
        index += 1;
      }
    } catch {
      warnings.push('lsblk unavailable');
    }

    const requiredMounts = this.requiredMounts();
    let mountIndex = disks.length + 1;
    for (const mount of requiredMounts) {
      if (!mount) continue;
      if (disks.some((disk) => disk.mount === mount)) continue;
      const usage = dfMap[mount];
      if (!usage) continue;
      const usedPercent = usage.sizeGb ? Math.round((usage.usedGb / usage.sizeGb) * 100) : 0;
      disks.push({
        id: `mount-${mount.replace(/[^\w.-]+/g, '_') || 'root'}`,
        name: mount === '/' ? 'Root FS' : `Mount ${mountIndex}`,
        model: '',
        serial: '',
        mount,
        fs: usage.fsType,
        sizeGb: usage.sizeGb,
        usedGb: usage.usedGb,
        temp: null,
        health: this.healthFromPercent(usedPercent)
      });
      mountIndex += 1;
    }

    if (!disks.length) {
      warnings.push('disk usage unavailable');
    }

    return { disks, warnings };
  }

  private findMountInfo(device: LsblkDevice): { mountpoint: string; fstype: string } | null {
    if (device.mountpoint) {
      return { mountpoint: device.mountpoint, fstype: device.fstype ?? '' };
    }
    if (!device.children) return null;
    for (const child of device.children) {
      const found = this.findMountInfo(child);
      if (found) return found;
    }
    return null;
  }

  private async getDiskTemp(name: string): Promise<number | null> {
    if (!name) return null;
    try {
      const { stdout } = await execFileAsync('smartctl', ['-A', `/dev/${name}`]);
      const lines = stdout.split('\n');
      for (const line of lines) {
        if (!line.toLowerCase().includes('temp')) continue;
        const parts = line.trim().split(/\s+/);
        const last = parts[parts.length - 1];
        const value = parseInt(last, 10);
        if (Number.isFinite(value)) return value;
      }
      return null;
    } catch {
      return null;
    }
  }

  private healthFromPercent(percent: number): HealthStatus {
    if (percent >= 90) return 'critical';
    if (percent >= 75) return 'warning';
    return 'ok';
  }

  private parseNumber(value?: string | number): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string') return parseFloat(value);
    return 0;
  }

  private parseProcessLine(line: string): MonitoringProcessItem | null {
    const parts = line.trim().split(/\s+/, 8);
    if (parts.length < 8) return null;

    const pid = parseInt(parts[0], 10);
    const user = parts[1] || '';
    const cpuPercent = parseFloat(parts[2]);
    const memPercent = parseFloat(parts[3]);
    const rssKb = parseInt(parts[4], 10);
    const vszKb = parseInt(parts[5], 10);
    const elapsedSec = parseInt(parts[6], 10);
    const command = parts[7] || '';

    if (!Number.isFinite(pid)) return null;

    return {
      pid,
      user,
      cpuPercent: Number.isFinite(cpuPercent) ? Number(cpuPercent.toFixed(1)) : 0,
      memPercent: Number.isFinite(memPercent) ? Number(memPercent.toFixed(1)) : 0,
      rssMb: Number.isFinite(rssKb) ? Number((rssKb / 1024).toFixed(1)) : 0,
      vszMb: Number.isFinite(vszKb) ? Number((vszKb / 1024).toFixed(1)) : 0,
      elapsedSec: Number.isFinite(elapsedSec) ? elapsedSec : null,
      command
    };
  }

  private isVirtualFilesystem(fsType: string, mount: string): boolean {
    const type = (fsType || '').toLowerCase();
    const virtualTypes = new Set([
      'tmpfs',
      'devtmpfs',
      'overlay',
      'squashfs',
      'proc',
      'sysfs',
      'cgroup',
      'cgroup2',
      'securityfs',
      'pstore',
      'debugfs',
      'tracefs',
      'hugetlbfs',
      'mqueue',
      'fusectl',
      'configfs',
      'autofs',
      'devpts',
      'nsfs',
      'ramfs',
      'binfmt_misc'
    ]);
    if (virtualTypes.has(type)) return true;
    if (mount.startsWith('/snap')) return true;
    return false;
  }

  private async getDfMap(): Promise<Record<string, DfUsage>> {
    try {
      const { stdout } = await execFileAsync('df', ['-kPT']);
      const lines = stdout.trim().split('\n').slice(1);
      const map: Record<string, DfUsage> = {};
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 7) continue;
        const fsType = parts[1] || '';
        const sizeKb = parseInt(parts[2], 10) || 0;
        const usedKb = parseInt(parts[3], 10) || 0;
        const freeKb = parseInt(parts[4], 10) || 0;
        const mount = parts[6];
        if (!mount) continue;
        map[mount] = {
          sizeGb: this.kbToGb(sizeKb),
          usedGb: this.kbToGb(usedKb),
          freeGb: this.kbToGb(freeKb),
          fsType
        };
      }
      return map;
    } catch {
      return {};
    }
  }

  private requiredMounts(): string[] {
    const mounts = new Set<string>();
    mounts.add('/');
    mounts.add('/data');

    const defaultVolumeMount = getDefaultStorageVolume().mountPath;
    if (defaultVolumeMount) mounts.add(defaultVolumeMount);

    const storageRoot = (appConfig.storageRoot || '').trim();
    if (storageRoot) mounts.add(storageRoot);

    return Array.from(mounts).filter(Boolean);
  }

  private delay(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
