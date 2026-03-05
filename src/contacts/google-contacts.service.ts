import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { google, people_v1 } from 'googleapis';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync } from 'crypto';
import { Model, Types } from 'mongoose';
import { appConfig } from '../common/config';
import { EphemeralStateService } from '../common/ephemeral-state.service';
import { Contact, ContactDocument } from './schemas/contact.schema';
import {
  GoogleContactsIntegration,
  GoogleContactsIntegrationDocument
} from './schemas/google-contacts.schema';

type EncryptedValue = { enc: string; iv: string; tag: string };
type OauthFlowState = { ownerId: string; codeVerifier: string; issuedAt: number };

@Injectable()
export class GoogleContactsService {
  private readonly logger = new Logger(GoogleContactsService.name);
  private readonly oauthStatePrefix = 'oauth:contacts:state:';

  constructor(
    @InjectModel(GoogleContactsIntegration.name)
    private readonly integrationModel: Model<GoogleContactsIntegrationDocument>,
    @InjectModel(Contact.name)
    private readonly contactModel: Model<ContactDocument>,
    private readonly stateStore: EphemeralStateService
  ) {}

  async createAuthUrl(ownerId: string): Promise<string> {
    const client = this.createClient();
    const state = this.createState(ownerId);
    type GenerateAuthUrlOptions = NonNullable<Parameters<typeof client.generateAuthUrl>[0]>;
    const authOptions: GenerateAuthUrlOptions = {
      access_type: 'offline',
      prompt: 'consent',
      scope: [
        'https://www.googleapis.com/auth/contacts.readonly',
        'https://www.googleapis.com/auth/userinfo.email',
        'openid',
        'profile'
      ],
      include_granted_scopes: true,
      state
    };
    if (appConfig.oauthPkceRequired) {
      const verifier = this.createPkceVerifier();
      await this.stateStore.setJson(this.stateKey(state), { ownerId, codeVerifier: verifier, issuedAt: Date.now() }, appConfig.oauthStateTtlMs);
      authOptions.code_challenge = this.createPkceChallenge(verifier);
      authOptions.code_challenge_method = 'S256' as GenerateAuthUrlOptions['code_challenge_method'];
    } else {
      await this.stateStore.setJson(this.stateKey(state), { ownerId, codeVerifier: '', issuedAt: Date.now() }, appConfig.oauthStateTtlMs);
    }
    return client.generateAuthUrl(authOptions);
  }

  async handleCallback(code: string, state: string) {
    const flow = await this.consumeState(state);
    const client = this.createClient();
    const tokenResponse = appConfig.oauthPkceRequired
      ? await client.getToken({
          code,
          codeVerifier: flow.codeVerifier,
          redirect_uri: process.env.GOOGLE_CONTACTS_REDIRECT_URI || appConfig.googleContactsRedirectUri
        })
      : await client.getToken(code);
    const { tokens } = tokenResponse;
    if (!tokens.access_token || !tokens.expiry_date) {
      this.logger.warn(`Contacts OAuth callback failed: missing access token owner=${flow.ownerId}`);
      throw new BadRequestException('Missing access token');
    }
    this.assertGrantedScopes(tokens.scope);
    client.setCredentials(tokens);
    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const info = await oauth2.userinfo.get();
    const googleSub = info.data.id;
    const email = info.data.email;
    if (!googleSub || !email) {
      this.logger.warn(`Contacts OAuth callback failed: missing userinfo owner=${flow.ownerId}`);
      throw new BadRequestException('Unable to fetch user info');
    }

    const refreshToken = tokens.refresh_token;
    const accessEncrypted = this.encrypt(tokens.access_token);
    const refreshEncrypted = refreshToken ? this.encrypt(refreshToken) : undefined;

    const stored = await this.integrationModel
      .findOne({ ownerId: new Types.ObjectId(flow.ownerId), googleSub })
      .exec();

    if (stored) {
      stored.email = email;
      stored.accessTokenEnc = accessEncrypted.enc;
      stored.accessTokenIv = accessEncrypted.iv;
      stored.accessTokenTag = accessEncrypted.tag;
      stored.expiryDate = tokens.expiry_date;
      stored.scope = tokens.scope ?? stored.scope;
      if (refreshEncrypted) {
        stored.refreshTokenEnc = refreshEncrypted.enc;
        stored.refreshTokenIv = refreshEncrypted.iv;
        stored.refreshTokenTag = refreshEncrypted.tag;
      }
      await stored.save();
      return { ownerId: flow.ownerId, email, googleSub };
    }

    if (!refreshEncrypted) {
      throw new BadRequestException('Missing refresh token. Reconnect with consent.');
    }

    const created = new this.integrationModel({
      ownerId: new Types.ObjectId(flow.ownerId),
      googleSub,
      email,
      accessTokenEnc: accessEncrypted.enc,
      accessTokenIv: accessEncrypted.iv,
      accessTokenTag: accessEncrypted.tag,
      refreshTokenEnc: refreshEncrypted.enc,
      refreshTokenIv: refreshEncrypted.iv,
      refreshTokenTag: refreshEncrypted.tag,
      expiryDate: tokens.expiry_date,
      scope: tokens.scope ?? '',
      lastSyncedAt: null
    });
    await created.save();
    return { ownerId: flow.ownerId, email, googleSub };
  }

  async getStatus(ownerId: string) {
    const stored = await this.integrationModel
      .findOne({ ownerId: new Types.ObjectId(ownerId) })
      .sort({ updatedAt: -1 })
      .exec();
    if (!stored) {
      return { connected: false };
    }
    return {
      connected: true,
      email: stored.email,
      lastSyncedAt: stored.lastSyncedAt ? stored.lastSyncedAt.toISOString() : null
    };
  }

  async disconnect(ownerId: string) {
    await this.integrationModel.deleteMany({ ownerId: new Types.ObjectId(ownerId) }).exec();
    return { ok: true };
  }

  async sync(ownerId: string) {
    const { client, email, integration } = await this.getAuthorizedClient(ownerId);
    const people = google.people({ version: 'v1', auth: client });

    let pageToken: string | undefined;
    let imported = 0;
    let updated = 0;
    do {
      const resp = await people.people.connections.list({
        resourceName: 'people/me',
        pageSize: 2000,
        pageToken,
        personFields: 'names,emailAddresses,phoneNumbers,organizations,addresses,biographies,metadata'
      });
      const connections = resp.data.connections ?? [];
      for (const person of connections) {
        const resourceName = person.resourceName;
        if (!resourceName) continue;
        const mapped = this.mapPerson(person);
        if (!mapped.displayName && !mapped.emails.length && !mapped.phones.length) {
          continue;
        }
        const existing = await this.contactModel
          .findOne({
            ownerId: new Types.ObjectId(ownerId),
            source: 'google',
            googleResourceName: resourceName
          })
          .exec();
        if (existing) {
          existing.firstName = mapped.firstName || '';
          existing.lastName = mapped.lastName || '';
          existing.displayName = mapped.displayName || '';
          existing.emails = mapped.emails;
          existing.phones = mapped.phones;
          existing.company = mapped.company || '';
          existing.address = mapped.address || '';
          existing.notes = mapped.notes || '';
          existing.tags = mapped.tags;
          await existing.save();
          updated += 1;
          continue;
        }
        const created = new this.contactModel({
          ownerId: new Types.ObjectId(ownerId),
          firstName: mapped.firstName || '',
          lastName: mapped.lastName || '',
          displayName: mapped.displayName || '',
          emails: mapped.emails,
          phones: mapped.phones,
          company: mapped.company || '',
          address: mapped.address || '',
          notes: mapped.notes || '',
          tags: mapped.tags,
          source: 'google',
          googleResourceName: resourceName
        });
        await created.save();
        imported += 1;
      }
      pageToken = resp.data.nextPageToken ?? undefined;
    } while (pageToken);

    integration.lastSyncedAt = new Date();
    await integration.save();
    return {
      ok: true,
      imported,
      updated,
      email,
      lastSyncedAt: integration.lastSyncedAt?.toISOString() ?? null
    };
  }

  private mapPerson(person: people_v1.Schema$Person) {
    const name = person.names?.[0];
    const firstName = name?.givenName?.trim() || '';
    const lastName = name?.familyName?.trim() || '';
    const displayName = name?.displayName?.trim() || [firstName, lastName].filter(Boolean).join(' ').trim();
    const emails =
      person.emailAddresses
        ?.map((entry) => ({
          value: entry.value?.trim() || '',
          label: (entry.type ?? entry.formattedType ?? undefined) as string | undefined
        }))
        .filter((entry) => entry.value) ?? [];
    const phones =
      person.phoneNumbers
        ?.map((entry) => ({
          value: entry.value?.trim() || '',
          label: (entry.type ?? entry.formattedType ?? undefined) as string | undefined
        }))
        .filter((entry) => entry.value) ?? [];
    const primaryOrg = person.organizations?.find((org) => org.metadata?.primary) ?? person.organizations?.[0];
    const primaryAddress = person.addresses?.find((addr) => addr.metadata?.primary) ?? person.addresses?.[0];
    const address = primaryAddress?.formattedValue?.trim() ||
      [primaryAddress?.streetAddress, primaryAddress?.city, primaryAddress?.country]
        .filter(Boolean)
        .join(', ')
        .trim() ||
      '';
    const notes = person.biographies?.[0]?.value?.trim() || '';
    return {
      firstName,
      lastName,
      displayName,
      emails,
      phones,
      company: primaryOrg?.name?.trim() || '',
      address,
      notes,
      tags: [] as string[]
    };
  }

  private async getAuthorizedClient(ownerId: string) {
    const integration = await this.integrationModel
      .findOne({ ownerId: new Types.ObjectId(ownerId) })
      .sort({ updatedAt: -1 })
      .exec();
    if (!integration) {
      throw new UnauthorizedException('Google contacts not connected');
    }
    const refreshToken = this.decrypt({
      enc: integration.refreshTokenEnc,
      iv: integration.refreshTokenIv,
      tag: integration.refreshTokenTag
    });
    const accessToken = integration.accessTokenEnc
      ? this.decrypt({ enc: integration.accessTokenEnc, iv: integration.accessTokenIv, tag: integration.accessTokenTag })
      : undefined;
    const client = this.createClient();
    client.setCredentials({
      access_token: accessToken,
      refresh_token: refreshToken,
      expiry_date: integration.expiryDate
    });
    const now = Date.now();
    if (!integration.expiryDate || integration.expiryDate <= now + 60 * 1000) {
      const refreshed = await client.getAccessToken();
      const token = refreshed?.token;
      if (token) {
        const encrypted = this.encrypt(token);
        integration.accessTokenEnc = encrypted.enc;
        integration.accessTokenIv = encrypted.iv;
        integration.accessTokenTag = encrypted.tag;
        integration.expiryDate = client.credentials.expiry_date ?? integration.expiryDate;
        await integration.save();
      }
    }
    return { client, email: integration.email, integration };
  }

  private createClient() {
    if (!appConfig.googleClientId || !appConfig.googleClientSecret) {
      throw new BadRequestException('Google OAuth not configured');
    }
    const redirectUri = process.env.GOOGLE_CONTACTS_REDIRECT_URI || appConfig.googleContactsRedirectUri;
    return new google.auth.OAuth2(appConfig.googleClientId, appConfig.googleClientSecret, redirectUri);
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
    const granted = (scopeRaw || '')
      .split(/\s+/)
      .map((scope) => scope.trim())
      .filter(Boolean);
    if (!granted.length) return;

    const allowed = new Set([
      'https://www.googleapis.com/auth/contacts.readonly',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
      'openid',
      'email',
      'profile'
    ]);
    const unexpected = granted.filter((scope) => !allowed.has(scope));
    if (unexpected.length) {
      throw new BadRequestException('Unexpected OAuth scope granted');
    }
  }

  private encrypt(value: string): EncryptedValue {
    const iv = randomBytes(12);
    const key = scryptSync(appConfig.sessionSecret, this.googleTokenSalt(), 32);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]).toString('base64');
    const tag = cipher.getAuthTag().toString('base64');
    return { enc, iv: iv.toString('base64'), tag };
  }

  private decrypt(data: EncryptedValue) {
    const key = scryptSync(appConfig.sessionSecret, this.googleTokenSalt(), 32);
    const iv = Buffer.from(data.iv, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(Buffer.from(data.tag, 'base64'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(data.enc, 'base64')), decipher.final()]);
    return decrypted.toString('utf8');
  }

  private googleTokenSalt(): string {
    const salt = appConfig.googleTokenEncryptionSalt.trim();
    if (!salt) {
      throw new BadRequestException('GOOGLE_TOKEN_ENCRYPTION_SALT is not configured');
    }
    return salt;
  }
}
