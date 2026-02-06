import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { google } from 'googleapis';
import { Model, Types } from 'mongoose';
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from 'crypto';
import { appConfig } from '../common/config';
import { GoogleToken, GoogleTokenDocument } from './schemas/google-token.schema';

type StoredToken = {
  accessToken: string;
  refreshTokenEnc: string;
  refreshTokenIv: string;
  refreshTokenTag: string;
  expiryDate: number;
  scope: string;
  googleSub: string;
  email: string;
};

@Injectable()
export class GoogleMailAuthService {
  constructor(@InjectModel(GoogleToken.name) private readonly tokenModel: Model<GoogleTokenDocument>) {}

  createAuthUrl(ownerId: string) {
    const client = this.createClient();
    const state = this.signState(ownerId);
    return client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [
        'https://www.googleapis.com/auth/gmail.modify',
        'https://www.googleapis.com/auth/gmail.send'
      ],
      include_granted_scopes: true,
      state
    });
  }

  async handleCallback(code: string, state: string) {
    const ownerId = this.verifyState(state);
    const client = this.createClient();
    const { tokens } = await client.getToken(code);
    if (!tokens.access_token || !tokens.expiry_date) {
      throw new BadRequestException('Missing access token');
    }
    client.setCredentials(tokens);
    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const info = await oauth2.userinfo.get();
    const googleSub = info.data.id;
    const email = info.data.email;
    if (!googleSub || !email) {
      throw new BadRequestException('Unable to fetch user info');
    }

    const refreshToken = tokens.refresh_token;
    const stored = await this.tokenModel
      .findOne({ ownerId: new Types.ObjectId(ownerId), googleSub })
      .exec();
    const encrypted = refreshToken ? this.encrypt(refreshToken) : undefined;

    if (stored) {
      stored.accessToken = tokens.access_token;
      stored.expiryDate = tokens.expiry_date;
      stored.scope = tokens.scope ?? stored.scope;
      stored.email = email;
      if (encrypted) {
        stored.refreshTokenEnc = encrypted.enc;
        stored.refreshTokenIv = encrypted.iv;
        stored.refreshTokenTag = encrypted.tag;
      }
      await stored.save();
      return { ownerId, email, googleSub };
    }

    if (!encrypted) {
      throw new BadRequestException('Missing refresh token. Reconnect with consent.');
    }

    const created = new this.tokenModel({
      ownerId: new Types.ObjectId(ownerId),
      googleSub,
      email,
      accessToken: tokens.access_token,
      expiryDate: tokens.expiry_date,
      scope: tokens.scope ?? '',
      refreshTokenEnc: encrypted.enc,
      refreshTokenIv: encrypted.iv,
      refreshTokenTag: encrypted.tag
    });
    await created.save();
    return { ownerId, email, googleSub };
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
    const client = this.createClient();
    client.setCredentials({
      access_token: stored.accessToken,
      refresh_token: refreshToken,
      expiry_date: stored.expiryDate
    });
    const now = Date.now();
    if (!stored.expiryDate || stored.expiryDate <= now + 60 * 1000) {
      const refreshed = await client.getAccessToken();
      const token = refreshed?.token;
      if (token) {
        stored.accessToken = token;
        stored.expiryDate = client.credentials.expiry_date ?? stored.expiryDate;
        await stored.save();
      }
    }
    return { client, email: stored.email };
  }

  private createClient() {
    if (!appConfig.googleClientId || !appConfig.googleClientSecret) {
      throw new BadRequestException('Google OAuth not configured');
    }
    return new google.auth.OAuth2(
      appConfig.googleClientId,
      appConfig.googleClientSecret,
      appConfig.googleRedirectUri
    );
  }

  private signState(ownerId: string) {
    const payload = `${ownerId}:${Date.now()}:${randomBytes(6).toString('hex')}`;
    const sig = createHmac('sha256', appConfig.sessionSecret).update(payload).digest('hex');
    return Buffer.from(`${payload}.${sig}`).toString('base64url');
  }

  private verifyState(state: string) {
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
    return ownerId;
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
