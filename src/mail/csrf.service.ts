import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';

@Injectable()
export class MailCsrfService {
  private tokens = new Map<string, { token: string; expiresAt: number }>();
  private ttlMs = 2 * 60 * 60 * 1000;

  issueToken(ownerId: string) {
    const token = randomBytes(24).toString('hex');
    this.tokens.set(ownerId, { token, expiresAt: Date.now() + this.ttlMs });
    return token;
  }

  validate(ownerId: string, token?: string) {
    if (!token) return false;
    const entry = this.tokens.get(ownerId);
    if (!entry) return false;
    if (entry.expiresAt < Date.now()) {
      this.tokens.delete(ownerId);
      return false;
    }
    return entry.token === token;
  }
}
