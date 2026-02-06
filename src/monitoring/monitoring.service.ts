import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as os from 'os';
import { promises as fs } from 'fs';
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

type MonitoringSummary = {
  generatedAt: string;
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
    usage: number;
    temp: number | null;
    load: string;
    history: number[];
  };
  ram: {
    usedGb: number;
    totalGb: number;
    cachedGb: number;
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

type DfUsage = { sizeGb: number; usedGb: number };

@Injectable()
export class MonitoringService {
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

    const [
      cpuUsage,
      cpuTemp,
      loadLabel,
      memory,
      uptimeHours,
      pingStats,
      networkSpeed,
      sessions,
      storageUsage,
      disks,
      ports
    ] = await Promise.all([
      this.getCpuUsage(),
      this.getCpuTemp(),
      this.getLoadLabel(),
      this.getMemoryInfo(),
      this.getUptimeHours(),
      this.getPingStats(),
      this.getNetworkSpeed(),
      this.getActiveSessions(),
      this.getStorageUsage(),
      this.getDiskList(),
      this.getPorts()
    ]);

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
      generatedAt: generatedAt.toISOString(),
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
        usage: cpuUsage,
        temp: cpuTemp,
        load: loadLabel,
        history: [...this.history.cpu]
      },
      ram: memory,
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

  private pushHistory(target: number[], value: number, limit = 12) {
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

  private async getDiskList(): Promise<MonitoringDisk[]> {
    const dfMap = await this.getDfMap();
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
      const disks: MonitoringDisk[] = [];
      for (const device of devices) {
        if (device.type !== 'disk') continue;
        const mountInfo = this.findMountInfo(device);
        const mount = mountInfo?.mountpoint ?? '';
        const fsType = mountInfo?.fstype ?? '';
        const usage = mount ? dfMap[mount] : undefined;
        const sizeGb = this.bytesToGb(this.parseNumber(device.size));
        const usedGb = usage?.usedGb ?? 0;
        const usedPercent = sizeGb ? Math.round((usedGb / sizeGb) * 100) : 0;
        const health = this.healthFromPercent(usedPercent);
        const temp = await this.getDiskTemp(device.name);
        disks.push({
          id: device.name,
          name: `Disque ${index}`,
          model: device.model ?? '',
          serial: device.serial ?? '',
          mount,
          fs: fsType,
          sizeGb,
          usedGb,
          temp,
          health
        });
        index += 1;
      }
      return disks;
    } catch {
      return [];
    }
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

  private async getDfMap(): Promise<Record<string, DfUsage>> {
    try {
      const { stdout } = await execFileAsync('df', ['-kP']);
      const lines = stdout.trim().split('\n').slice(1);
      const map: Record<string, DfUsage> = {};
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 6) continue;
        const sizeKb = parseInt(parts[1], 10) || 0;
        const usedKb = parseInt(parts[2], 10) || 0;
        const mount = parts[5];
        map[mount] = {
          sizeGb: this.kbToGb(sizeKb),
          usedGb: this.kbToGb(usedKb)
        };
      }
      return map;
    } catch {
      return {};
    }
  }

  private delay(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
