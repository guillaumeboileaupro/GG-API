import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { appConfig } from '../common/config';
import { EphemeralStateService } from '../common/ephemeral-state.service';

@Injectable()
export class MailCsrfService {
  private readonly keyPrefix = 'mail:csrf:';
  private readonly ttlMs = appConfig.csrfCookieTtlSec * 1000;

  constructor(private readonly stateStore: EphemeralStateService) {}

  async issueToken(ownerId: string): Promise<string> {
    const token = randomBytes(24).toString('hex');
    await this.stateStore.setJson(this.tokenKey(ownerId), { token }, this.ttlMs);
    return token;
  }

  async validate(ownerId: string, token?: string): Promise<boolean> {
    if (!token) return false;
    const entry = await this.stateStore.getJson<{ token: string }>(this.tokenKey(ownerId));
    if (!entry) return false;
    return entry.token === token;
  }

  private tokenKey(ownerId: string): string {
    return `${this.keyPrefix}${ownerId}`;
  }
}
