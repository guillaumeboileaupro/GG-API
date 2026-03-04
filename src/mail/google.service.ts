import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { google } from 'googleapis';
import { Model, Types } from 'mongoose';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync } from 'crypto';
import { appConfig } from '../common/config';
import { EphemeralStateService } from '../common/ephemeral-state.service';
import { GoogleToken, GoogleTokenDocument } from './schemas/google-token.schema';

type StoredToken = {
  accessToken: string;
  accessTokenEnc?: string;
  accessTokenIv?: string;
  accessTokenTag?: string;
  refreshTokenEnc: string;
  refreshTokenIv: string;
  refreshTokenTag: string;
  expiryDate: number;
  scope: string;
  googleSub: string;
  email: string;
};

type GoogleAuthStatus = {
  connected: boolean;
  email?: string;
  googleSub?: string;
  scopes?: string[];
  lastConnectedAt?: string;
  updatedAt?: string;
};

type OauthFlowState = {
  ownerId: string;
  codeVerifier: string;
  issuedAt: number;
};
type GoogleAuthOptions = {
  access_type: 'offline';
  prompt: 'consent';
  scope: string[];
  include_granted_scopes: true;
  state: string;
  code_challenge?: string;
  code_challenge_method?: 'S256';
};

@Injectable()
export class GoogleMailAuthService {
  private readonly logger = new Logger(GoogleMailAuthService.name);
  private readonly oauthStatePrefix = 'oauth:mail:state:';

  constructor(
    @InjectModel(GoogleToken.name) private readonly tokenModel: Model<GoogleTokenDocument>,
    private readonly stateStore: EphemeralStateService
  ) {}

  async createAuthUrl(ownerId: string): Promise<string> {
    const client = this.createClient();
    const state = this.createState(ownerId);
    const authOptions: GoogleAuthOptions = {
      access_type: 'offline',
      prompt: 'consent',
      scope: appConfig.googleScopes,
      include_granted_scopes: true,
      state
    };
    if (appConfig.oauthPkceRequired) {
      const verifier = this.createPkceVerifier();
      await this.stateStore.setJson(this.stateKey(state), { ownerId, codeVerifier: verifier, issuedAt: Date.now() }, appConfig.oauthStateTtlMs);
      authOptions.code_challenge = this.createPkceChallenge(verifier);
      authOptions.code_challenge_method = 'S256';
    } else {
      await this.stateStore.setJson(this.stateKey(state), { ownerId, codeVerifier: '', issuedAt: Date.now() }, appConfig.oauthStateTtlMs);
    }
    return client.generateAuthUrl(authOptions);
  }

  async handleCallback(code: string, state: string) {
    const flow = await this.consumeState(state);
    const client = this.createClient();
    const tokenPayload = appConfig.oauthPkceRequired
      ? { code, codeVerifier: flow.codeVerifier, redirect_uri: appConfig.googleRedirectUri }
      : code;
    const { tokens } = await client.getToken(tokenPayload);
    if (!tokens.access_token || !tokens.expiry_date) {
      this.logger.warn(`Google callback failed: missing access token owner=${flow.ownerId}`);
      throw new BadRequestException('Missing access token');
    }
    this.assertGrantedScopes(tokens.scope);
    client.setCredentials(tokens);
    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const info = await oauth2.userinfo.get();
    const googleSub = info.data.id;
    const email = info.data.email;
    if (!googleSub || !email) {
      this.logger.warn(`Google callback failed: missing userinfo owner=${flow.ownerId}`);
      throw new BadRequestException('Unable to fetch user info');
    }

    const refreshToken = tokens.refresh_token;
    const accessEncrypted = this.encrypt(tokens.access_token);
    const stored = await this.tokenModel
      .findOne({ ownerId: new Types.ObjectId(flow.ownerId), googleSub })
      .exec();
    const encrypted = refreshToken ? this.encrypt(refreshToken) : undefined;

    if (stored) {
      stored.accessToken = '';
      stored.accessTokenEnc = accessEncrypted.enc;
      stored.accessTokenIv = accessEncrypted.iv;
      stored.accessTokenTag = accessEncrypted.tag;
      stored.expiryDate = tokens.expiry_date;
      stored.scope = tokens.scope ?? stored.scope;
      stored.email = email;
      if (encrypted) {
        stored.refreshTokenEnc = encrypted.enc;
        stored.refreshTokenIv = encrypted.iv;
        stored.refreshTokenTag = encrypted.tag;
      }
      await stored.save();
      return { ownerId: flow.ownerId, email, googleSub };
    }

    if (!encrypted) {
      throw new BadRequestException('Missing refresh token. Reconnect with consent.');
    }

    const created = new this.tokenModel({
      ownerId: new Types.ObjectId(flow.ownerId),
      googleSub,
      email,
      accessToken: '',
      accessTokenEnc: accessEncrypted.enc,
      accessTokenIv: accessEncrypted.iv,
      accessTokenTag: accessEncrypted.tag,
      expiryDate: tokens.expiry_date,
      scope: tokens.scope ?? '',
      refreshTokenEnc: encrypted.enc,
      refreshTokenIv: encrypted.iv,
      refreshTokenTag: encrypted.tag
    });
    await created.save();
    return { ownerId: flow.ownerId, email, googleSub };
  }

  async getStatus(ownerId: string): Promise<GoogleAuthStatus> {
    const stored = await this.tokenModel
      .findOne({ ownerId: new Types.ObjectId(ownerId) })
      .sort({ updatedAt: -1 })
      .exec();

    if (!stored) {
      return { connected: false };
    }

    return {
      connected: true,
      email: stored.email,
      googleSub: stored.googleSub,
      scopes: this.parseScopes(stored.scope),
      lastConnectedAt: stored.updatedAt ? stored.updatedAt.toISOString() : undefined,
      updatedAt: stored.updatedAt ? stored.updatedAt.toISOString() : undefined
    };
  }

  async disconnect(ownerId: string): Promise<{ ok: true }> {
    const tokens = await this.tokenModel
      .find({ ownerId: new Types.ObjectId(ownerId) })
      .exec();

    for (const stored of tokens) {
      const refreshToken = this.decrypt({
        enc: stored.refreshTokenEnc,
        iv: stored.refreshTokenIv,
        tag: stored.refreshTokenTag
      });
      const client = this.createClient();
      client.setCredentials({ refresh_token: refreshToken });
      try {
        await client.revokeCredentials();
      } catch {
        // Ignore revoke failures and continue cleanup.
      }
    }

    await this.tokenModel.deleteMany({ ownerId: new Types.ObjectId(ownerId) }).exec();
    return { ok: true };
  }

  async getAuthorizedClient(ownerId: string, googleSub?: string) {
    const query = googleSub
      ? { ownerId: new Types.ObjectId(ownerId), googleSub }
      : { ownerId: new Types.ObjectId(ownerId) };
    const stored = await this.tokenModel
      .findOne(query)
      .sort({ updatedAt: -1 })
      .exec();
    if (!stored) {
      throw new UnauthorizedException('Google account not connected');
    }
    const refreshToken = this.decrypt({
      enc: stored.refreshTokenEnc,
      iv: stored.refreshTokenIv,
      tag: stored.refreshTokenTag
    });
    const accessToken = this.resolveAccessToken(stored);
    const client = this.createClient();
    client.setCredentials({
      access_token: accessToken || undefined,
      refresh_token: refreshToken,
      expiry_date: stored.expiryDate
    });
    const now = Date.now();
    if (!stored.expiryDate || stored.expiryDate <= now + 60 * 1000) {
      const refreshed = await client.getAccessToken();
      const token = refreshed?.token;
      if (token) {
        const encryptedAccess = this.encrypt(token);
        stored.accessToken = '';
        stored.accessTokenEnc = encryptedAccess.enc;
        stored.accessTokenIv = encryptedAccess.iv;
        stored.accessTokenTag = encryptedAccess.tag;
        stored.expiryDate = client.credentials.expiry_date ?? stored.expiryDate;
        await stored.save();
      }
    }
    return { client, email: stored.email, scopes: this.parseScopes(stored.scope) };
  }

  private createClient() {
    if (!appConfig.googleClientId || !appConfig.googleClientSecret) {
      throw new ServiceUnavailableException({ error: 'google_not_configured' });
    }
    return new google.auth.OAuth2(
      appConfig.googleClientId,
      appConfig.googleClientSecret,
      appConfig.googleRedirectUri
    );
  }

  private createState(ownerId: string) {
    const payload = `${ownerId}:${Date.now()}:${randomBytes(6).toString('hex')}`;
    const sig = createHmac('sha256', appConfig.sessionSecret).update(payload).digest('hex');
    return Buffer.from(`${payload}.${sig}`).toString('base64url');
  }

  private async consumeState(state: string): Promise<OauthFlowState> {
    const decoded = Buffer.from(state, 'base64url').toString('utf8');
    const [payload, sig] = decoded.split('.');
    if (!payload || !sig) {
      throw new BadRequestException('Invalid state');
    }
    const expected = createHmac('sha256', appConfig.sessionSecret).update(payload).digest('hex');
    if (expected !== sig) {
      throw new BadRequestException('Invalid state signature');
    }
    const ownerId = payload.split(':')[0];
    if (!ownerId) {
      throw new BadRequestException('Invalid state payload');
    }
    const flow = await this.stateStore.consumeJson<OauthFlowState>(this.stateKey(state));
    if (!flow) {
      throw new BadRequestException('Invalid state session');
    }
    if (flow.ownerId !== ownerId) {
      throw new BadRequestException('Invalid state owner');
    }
    if (Date.now() - flow.issuedAt > appConfig.oauthStateTtlMs) {
      throw new BadRequestException('Expired state');
    }
    return flow;
  }

  private stateKey(state: string): string {
    return `${this.oauthStatePrefix}${state}`;
  }

  private createPkceVerifier(): string {
    return randomBytes(64).toString('base64url');
  }

  private createPkceChallenge(verifier: string): string {
    return createHash('sha256').update(verifier).digest('base64url');
  }

  private assertGrantedScopes(scopeRaw?: string | null): void {
    const granted = this.parseScopes(scopeRaw || '');
    if (!granted.length) return;
    const allowed = new Set([
      ...appConfig.googleScopes,
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile'
    ]);
    const unexpected = granted.filter((scope) => !allowed.has(scope));
    if (unexpected.length) {
      throw new BadRequestException('Unexpected OAuth scope granted');
    }
  }

  private parseScopes(scopes: string) {
    return (scopes || '')
      .split(/\s+/)
      .map((scope) => scope.trim())
      .filter(Boolean);
  }

  private resolveAccessToken(stored: StoredToken): string {
    if (stored.accessTokenEnc && stored.accessTokenIv && stored.accessTokenTag) {
      try {
        return this.decrypt({
          enc: stored.accessTokenEnc,
          iv: stored.accessTokenIv,
          tag: stored.accessTokenTag
        });
      } catch {
        // fallback below for backward compatibility with legacy plain tokens
      }
    }
    return stored.accessToken || '';
  }

  private encrypt(token: string) {
    const iv = randomBytes(12);
    const key = scryptSync(appConfig.sessionSecret, 'mail_refresh', 32);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]).toString('base64');
    const tag = cipher.getAuthTag().toString('base64');
    return { enc, iv: iv.toString('base64'), tag };
  }

  private decrypt(data: { enc: string; iv: string; tag: string }) {
    const key = scryptSync(appConfig.sessionSecret, 'mail_refresh', 32);
    const iv = Buffer.from(data.iv, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(Buffer.from(data.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(data.enc, 'base64')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  }
}
