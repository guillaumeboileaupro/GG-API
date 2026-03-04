import { Injectable, Logger, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import Redis from 'ioredis';
import { appConfig } from './config';

@Injectable()
export class EphemeralStateService implements OnModuleDestroy {
  private readonly logger = new Logger(EphemeralStateService.name);
  private readonly redis: Redis;
  private redisWarned = false;

  constructor() {
    this.redis = new Redis({
      host: appConfig.redisHost,
      port: appConfig.redisPort,
      password: appConfig.redisPassword || undefined,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true
    });
    this.redis.on('error', (error) => {
      if (!this.redisWarned) {
        this.logger.warn(`Redis unavailable for ephemeral state: ${error.message}`);
        this.redisWarned = true;
      }
    });
    this.redis.on('ready', () => {
      this.redisWarned = false;
    });
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.redis.quit();
    } catch {
      // Ignore Redis shutdown errors.
    }
  }

  async setJson(key: string, value: JsonValue, ttlMs: number): Promise<void> {
    this.ensurePositiveTtl(ttlMs);
    const payload = JSON.stringify(value);
    try {
      await this.ensureConnected();
      await this.redis.set(key, payload, 'PX', ttlMs);
    } catch {
      throw new ServiceUnavailableException('Redis unavailable for secure state');
    }
  }

  async getJson<T>(key: string): Promise<T | null> {
    try {
      await this.ensureConnected();
      const raw = await this.redis.get(key);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    } catch {
      throw new ServiceUnavailableException('Redis unavailable for secure state');
    }
  }

  async consumeJson<T>(key: string): Promise<T | null> {
    try {
      await this.ensureConnected();
      const result = await this.redis.multi().get(key).del(key).exec();
      const raw = result?.[0]?.[1];
      if (typeof raw !== 'string') return null;
      return JSON.parse(raw) as T;
    } catch {
      throw new ServiceUnavailableException('Redis unavailable for secure state');
    }
  }

  private ensurePositiveTtl(ttlMs: number): void {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new ServiceUnavailableException('Invalid secure state ttl');
    }
  }

  private async ensureConnected(): Promise<void> {
    if (this.redis.status === 'wait') {
      await this.redis.connect();
    }
  }
}
