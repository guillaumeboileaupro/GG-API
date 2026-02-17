import Redis from 'ioredis';

export type RateLimiterRes = {
  consumedPoints: number;
  remainingPoints: number;
  msBeforeNext: number;
  isFirstInDuration?: boolean;
};

type BaseRateLimiterOptions = {
  keyPrefix?: string;
  points: number;
  duration: number;
};

type RateLimiterRedisOptions = BaseRateLimiterOptions & {
  storeClient: Redis;
};

type MemoryEntry = {
  count: number;
  resetAt: number;
};

export class RateLimiterMemory {
  private readonly entries = new Map<string, MemoryEntry>();
  private cleanupTick = 0;
  private readonly keyPrefix: string;
  private readonly points: number;
  private readonly durationMs: number;

  constructor(options: BaseRateLimiterOptions) {
    this.keyPrefix = options.keyPrefix || 'rate';
    this.points = Math.max(1, options.points);
    this.durationMs = Math.max(1, options.duration) * 1000;
  }

  async consume(key: string): Promise<RateLimiterRes> {
    this.cleanupTick += 1;
    if (this.cleanupTick % 1024 === 0) {
      this.cleanupExpired();
    }

    const now = Date.now();
    const fullKey = this.fullKey(key);
    const current = this.entries.get(fullKey);
    const isExpired = !current || current.resetAt <= now;
    const count = isExpired ? 1 : current.count + 1;
    const resetAt = isExpired ? now + this.durationMs : current.resetAt;
    this.entries.set(fullKey, { count, resetAt });

    const result = this.buildResult(count, resetAt, isExpired);
    if (count > this.points) {
      throw result;
    }
    return result;
  }

  private cleanupExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries.entries()) {
      if (entry.resetAt <= now) {
        this.entries.delete(key);
      }
    }
  }

  private fullKey(key: string): string {
    return `${this.keyPrefix}:${key}`;
  }

  private buildResult(consumedPoints: number, resetAt: number, isFirstInDuration: boolean): RateLimiterRes {
    const remainingPoints = Math.max(0, this.points - consumedPoints);
    const msBeforeNext = Math.max(1, resetAt - Date.now());
    return { consumedPoints, remainingPoints, msBeforeNext, isFirstInDuration };
  }
}

export class RateLimiterRedis {
  private readonly client: Redis;
  private readonly keyPrefix: string;
  private readonly points: number;
  private readonly durationMs: number;

  constructor(options: RateLimiterRedisOptions) {
    this.client = options.storeClient;
    this.keyPrefix = options.keyPrefix || 'rate';
    this.points = Math.max(1, options.points);
    this.durationMs = Math.max(1, options.duration) * 1000;
  }

  async consume(key: string): Promise<RateLimiterRes> {
    const redisKey = `${this.keyPrefix}:${key}`;
    const consumedPoints = await this.client.incr(redisKey);
    if (consumedPoints === 1) {
      await this.client.pexpire(redisKey, this.durationMs);
    }
    const ttl = await this.client.pttl(redisKey);
    const msBeforeNext = ttl > 0 ? ttl : this.durationMs;
    const remainingPoints = Math.max(0, this.points - consumedPoints);
    const result: RateLimiterRes = {
      consumedPoints,
      remainingPoints,
      msBeforeNext,
      isFirstInDuration: consumedPoints === 1
    };

    if (consumedPoints > this.points) {
      throw result;
    }
    return result;
  }
}
