import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { appConfig } from './config';
import {
  SecurityEvent,
  SecurityEventDocument,
  SecurityEventSeverity
} from './schemas/security-event.schema';

export type SecurityEventInput = {
  type: string;
  severity?: SecurityEventSeverity;
  message?: string;
  ip?: string;
  requestId?: string;
  userId?: string;
  emailMasked?: string;
  path?: string;
  method?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
};

export type SecurityEventListParams = {
  limit?: number;
  severity?: SecurityEventSeverity;
  type?: string;
  ip?: string;
};

@Injectable()
export class SecurityEventService implements OnModuleInit {
  private readonly logger = new Logger(SecurityEventService.name);

  constructor(@InjectModel(SecurityEvent.name) private readonly eventModel: Model<SecurityEventDocument>) {}

  async onModuleInit(): Promise<void> {
    const ttl = Number.isFinite(appConfig.securityEventsTtlSec)
      ? Math.max(3600, Math.floor(appConfig.securityEventsTtlSec))
      : 15552000;
    try {
      await this.eventModel.collection.createIndex({ timestamp: 1 }, { expireAfterSeconds: ttl });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Unable to ensure TTL index for security events: ${message}`);
    }
  }

  async append(input: SecurityEventInput): Promise<void> {
    const payload: SecurityEvent = {
      type: (input.type || 'security_event').trim(),
      severity: input.severity || 'warn',
      timestamp: new Date(),
      message: (input.message || '').trim(),
      ip: this.sanitizeValue(input.ip, 64),
      requestId: this.sanitizeValue(input.requestId, 128),
      userId: this.sanitizeValue(input.userId, 64),
      emailMasked: this.sanitizeValue(input.emailMasked, 160),
      path: this.sanitizeValue(input.path, 256),
      method: this.sanitizeValue(input.method, 16).toUpperCase(),
      userAgent: this.sanitizeValue(input.userAgent, 512),
      metadata: input.metadata || {}
    };

    try {
      await this.eventModel.create(payload);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Unable to persist security event '${payload.type}': ${message}`);
    }
  }

  async appendWithSpikeAlert(
    input: SecurityEventInput,
    options?: { windowMs?: number; threshold?: number; spikeType?: string; dedupeType?: string }
  ): Promise<void> {
    await this.append(input);
    const ip = this.sanitizeValue(input.ip, 64);
    if (!ip) {
      return;
    }

    const windowMs = Number.isFinite(options?.windowMs) ? Math.max(30_000, Number(options?.windowMs)) : appConfig.securityAlertWindowMs;
    const threshold = Number.isFinite(options?.threshold)
      ? Math.max(2, Math.floor(Number(options?.threshold)))
      : appConfig.securityAlertThreshold;

    const since = new Date(Date.now() - windowMs);
    const sourceType = this.sanitizeValue(input.type, 80) || 'security_event';
    const spikeType = this.sanitizeValue(options?.spikeType, 80) || `${sourceType}_spike`;

    try {
      const [count, existingSpike] = await Promise.all([
        this.eventModel.countDocuments({ type: sourceType, ip, timestamp: { $gte: since } }).exec(),
        this.eventModel.findOne({ type: spikeType, ip, timestamp: { $gte: since } }).exec()
      ]);

      if (count < threshold || existingSpike) {
        return;
      }

      await this.append({
        type: spikeType,
        severity: 'alert',
        message: `Security spike detected for ${sourceType}`,
        ip,
        metadata: {
          sourceType,
          count,
          threshold,
          windowMs
        }
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Unable to evaluate security spike for '${sourceType}': ${message}`);
    }
  }

  async list(params?: SecurityEventListParams): Promise<SecurityEventDocument[]> {
    const safeLimit = this.normalizeLimit(params?.limit);
    const query: Record<string, unknown> = {};
    if (params?.severity) {
      query.severity = params.severity;
    }
    if ((params?.type || '').trim()) {
      query.type = params?.type?.trim();
    }
    if ((params?.ip || '').trim()) {
      query.ip = params?.ip?.trim();
    }

    return this.eventModel.find(query).sort({ timestamp: -1 }).limit(safeLimit).exec();
  }

  private normalizeLimit(value?: number): number {
    if (!Number.isFinite(value)) {
      return 200;
    }
    const parsed = Math.floor(Number(value));
    if (parsed <= 0) {
      return 200;
    }
    return Math.min(parsed, 1000);
  }

  private sanitizeValue(value: string | undefined, maxLength: number): string {
    const normalized = (value || '').replace(/[\u0000-\u001f]/g, '').trim();
    if (!normalized) {
      return '';
    }
    return normalized.slice(0, maxLength);
  }

}
