import { BadRequestException, Injectable, NotFoundException, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';
import { Model, Types } from 'mongoose';
import {
  VaultEntryDto,
  VaultEntrySecretDto,
  VaultPasswordCheckDto,
  VaultPasswordCheckLevel,
  VaultPasswordChecksDto
} from 'personal-cloud-shared';
import { appConfig } from '../common/config';
import { CreateVaultEntryDto, UpdateVaultEntryDto } from './dto/vault-entry.dto';
import { VaultEntry, VaultEntryDocument } from './schemas/vault-entry.schema';

type VaultEntrySerializedInput = {
  _id: Types.ObjectId;
  title: string;
  username?: string;
  uri?: string;
  titleEnc?: string;
  titleIv?: string;
  titleTag?: string;
  usernameEnc?: string;
  usernameIv?: string;
  usernameTag?: string;
  uriEnc?: string;
  uriIv?: string;
  uriTag?: string;
  passwordEnc: string;
  passwordIv: string;
  passwordTag: string;
  notesEnc?: string;
  notesIv?: string;
  notesTag?: string;
  createdAt?: Date;
  updatedAt?: Date;
};

@Injectable()
export class VaultService implements OnModuleInit {
  private readonly key = scryptSync(
    appConfig.sessionSecret || 'gg_project_local_vault_secret',
    'vault_entry',
    32
  );

  constructor(
    @InjectModel(VaultEntry.name)
    private readonly vaultModel: Model<VaultEntryDocument>
  ) {}

  async onModuleInit(): Promise<void> {
    this.migrateAllLegacyEntries().catch(() => undefined);
  }

  async listEntries(userId: string): Promise<VaultEntryDto[]> {
    const ownerId = this.toObjectId(userId);
    const items = await this.vaultModel.find({ userId: ownerId }).sort({ updatedAt: -1 });
    for (const item of items) {
      await this.migrateLegacyEntryIfNeeded(item);
    }
    return items.map((item) => this.serializeEntry(item.toObject()));
  }

  async createEntry(userId: string, payload: CreateVaultEntryDto): Promise<VaultEntryDto> {
    const title = payload.title.trim();
    if (!title) {
      throw new BadRequestException('Title is required');
    }
    if (!payload.password || payload.password.length < 1) {
      throw new BadRequestException('Password is required');
    }

    const passwordCipher = this.encryptValue(payload.password);
    const notesCipher = this.encryptOptionalValue(payload.notes);
    const titleCipher = this.encryptValue(title);
    const usernameCipher = this.encryptOptionalValue(this.cleanText(payload.username, 160));
    const uriCipher = this.encryptOptionalValue(this.cleanText(payload.uri, 2048));

    const created = await this.vaultModel.create({
      userId: this.toObjectId(userId),
      title: '',
      username: '',
      uri: '',
      titleEnc: titleCipher.enc,
      titleIv: titleCipher.iv,
      titleTag: titleCipher.tag,
      usernameEnc: usernameCipher.enc,
      usernameIv: usernameCipher.iv,
      usernameTag: usernameCipher.tag,
      uriEnc: uriCipher.enc,
      uriIv: uriCipher.iv,
      uriTag: uriCipher.tag,
      passwordEnc: passwordCipher.enc,
      passwordIv: passwordCipher.iv,
      passwordTag: passwordCipher.tag,
      notesEnc: notesCipher.enc,
      notesIv: notesCipher.iv,
      notesTag: notesCipher.tag
    });

    return this.serializeEntry(created.toObject());
  }

  async updateEntry(userId: string, id: string, payload: UpdateVaultEntryDto): Promise<VaultEntryDto> {
    const entry = await this.vaultModel.findOne({ _id: this.toObjectId(id), userId: this.toObjectId(userId) });
    if (!entry) {
      throw new NotFoundException('Vault entry not found');
    }
    await this.migrateLegacyEntryIfNeeded(entry);

    if (payload.title !== undefined) {
      const title = payload.title.trim();
      if (!title) {
        throw new BadRequestException('Title is required');
      }
      const titleCipher = this.encryptValue(title);
      entry.titleEnc = titleCipher.enc;
      entry.titleIv = titleCipher.iv;
      entry.titleTag = titleCipher.tag;
      entry.title = '';
    }

    if (payload.username !== undefined) {
      const usernameCipher = this.encryptOptionalValue(this.cleanText(payload.username, 160));
      entry.usernameEnc = usernameCipher.enc;
      entry.usernameIv = usernameCipher.iv;
      entry.usernameTag = usernameCipher.tag;
      entry.username = '';
    }

    if (payload.uri !== undefined) {
      const uriCipher = this.encryptOptionalValue(this.cleanText(payload.uri, 2048));
      entry.uriEnc = uriCipher.enc;
      entry.uriIv = uriCipher.iv;
      entry.uriTag = uriCipher.tag;
      entry.uri = '';
    }

    if (payload.notes !== undefined) {
      const notesCipher = this.encryptOptionalValue(payload.notes);
      entry.notesEnc = notesCipher.enc;
      entry.notesIv = notesCipher.iv;
      entry.notesTag = notesCipher.tag;
    }

    if (payload.password !== undefined) {
      if (!payload.password || payload.password.length < 1) {
        throw new BadRequestException('Password cannot be empty');
      }
      const passwordCipher = this.encryptValue(payload.password);
      entry.passwordEnc = passwordCipher.enc;
      entry.passwordIv = passwordCipher.iv;
      entry.passwordTag = passwordCipher.tag;
    }

    await entry.save();
    return this.serializeEntry(entry.toObject());
  }

  async deleteEntry(userId: string, id: string): Promise<void> {
    const result = await this.vaultModel.deleteOne({
      _id: this.toObjectId(id),
      userId: this.toObjectId(userId)
    });
    if (!result.deletedCount) {
      throw new NotFoundException('Vault entry not found');
    }
  }

  async getEntrySecret(userId: string, id: string): Promise<VaultEntrySecretDto> {
    const entry = await this.vaultModel
      .findOne({ _id: this.toObjectId(id), userId: this.toObjectId(userId) })
      .lean();
    if (!entry) {
      throw new NotFoundException('Vault entry not found');
    }

    return {
      id: String(entry._id),
      password: this.decryptValue(entry.passwordEnc, entry.passwordIv, entry.passwordTag)
    };
  }

  async getPasswordChecks(userId: string): Promise<VaultPasswordChecksDto> {
    const ownerId = this.toObjectId(userId);
    const entries = await this.vaultModel
      .find({ userId: ownerId })
      .select({ _id: 1, passwordEnc: 1, passwordIv: 1, passwordTag: 1 })
      .lean();

    const passwordsById: Record<string, string> = {};
    for (const entry of entries) {
      try {
        passwordsById[String(entry._id)] = this.decryptValue(entry.passwordEnc, entry.passwordIv, entry.passwordTag);
      } catch {
        passwordsById[String(entry._id)] = '';
      }
    }

    const useCountByFingerprint: Record<string, number> = {};
    for (const password of Object.values(passwordsById)) {
      if (!password) continue;
      const fingerprint = this.passwordFingerprint(password);
      useCountByFingerprint[fingerprint] = (useCountByFingerprint[fingerprint] || 0) + 1;
    }

    const items: VaultPasswordCheckDto[] = [];
    for (const entry of entries) {
      const entryId = String(entry._id);
      const password = passwordsById[entryId];
      if (!password) {
        items.push({
          entryId,
          available: false,
          score: 0,
          level: 'unknown',
          reused: 0
        });
        continue;
      }
      const score = this.scorePassword(password);
      const level = this.levelFromScore(score);
      const fingerprint = this.passwordFingerprint(password);
      const reused = Math.max(0, (useCountByFingerprint[fingerprint] || 0) - 1);
      items.push({
        entryId,
        available: true,
        score,
        level,
        reused
      });
    }

    return {
      items,
      generatedAt: new Date().toISOString()
    };
  }

  decryptStoredValue(enc: string, iv: string, tag: string): string {
    return this.decryptValue(enc, iv, tag);
  }

  decryptStoredOptionalValue(enc?: string, iv?: string, tag?: string): string {
    return this.decryptOptionalValue(enc, iv, tag);
  }

  private serializeEntry(entry: VaultEntrySerializedInput): VaultEntryDto {
    return {
      id: String(entry._id),
      title: this.readEncryptedOrLegacy(entry.titleEnc, entry.titleIv, entry.titleTag, entry.title, 160),
      username: this.readEncryptedOrLegacy(entry.usernameEnc, entry.usernameIv, entry.usernameTag, entry.username, 160),
      uri: this.readEncryptedOrLegacy(entry.uriEnc, entry.uriIv, entry.uriTag, entry.uri, 2048),
      notes: this.decryptOptionalValue(entry.notesEnc, entry.notesIv, entry.notesTag),
      hasPassword: true,
      createdAt: entry.createdAt ? entry.createdAt.toISOString() : undefined,
      updatedAt: entry.updatedAt ? entry.updatedAt.toISOString() : undefined
    };
  }

  private toObjectId(id: string): Types.ObjectId {
    try {
      return new Types.ObjectId(id);
    } catch {
      throw new BadRequestException('Invalid id');
    }
  }

  private cleanText(value: string | undefined, maxLength: number): string {
    const clean = (value || '').trim();
    if (!clean) {
      return '';
    }
    if (clean.length <= maxLength) {
      return clean;
    }
    return clean.slice(0, maxLength);
  }

  private encryptOptionalValue(
    value: string | undefined
  ): { enc: string; iv: string; tag: string } {
    const clean = (value || '').trim();
    if (!clean) {
      return { enc: '', iv: '', tag: '' };
    }
    return this.encryptValue(clean);
  }

  private decryptOptionalValue(enc?: string, iv?: string, tag?: string): string {
    if (!enc || !iv || !tag) {
      return '';
    }
    try {
      return this.decryptValue(enc, iv, tag);
    } catch {
      return '';
    }
  }

  private readEncryptedOrLegacy(
    enc: string | undefined,
    iv: string | undefined,
    tag: string | undefined,
    legacy: string | undefined,
    maxLength: number
  ): string {
    const decrypted = this.decryptOptionalValue(enc, iv, tag);
    if (decrypted) {
      return this.cleanText(decrypted, maxLength);
    }
    return this.cleanText(legacy, maxLength);
  }

  private async migrateLegacyEntryIfNeeded(entry: VaultEntryDocument): Promise<void> {
    const titleValue = this.readEncryptedOrLegacy(entry.titleEnc, entry.titleIv, entry.titleTag, entry.title, 160);
    const usernameValue = this.readEncryptedOrLegacy(entry.usernameEnc, entry.usernameIv, entry.usernameTag, entry.username, 160);
    const uriValue = this.readEncryptedOrLegacy(entry.uriEnc, entry.uriIv, entry.uriTag, entry.uri, 2048);

    let changed = false;

    if (titleValue && (!entry.titleEnc || !entry.titleIv || !entry.titleTag || (entry.title || '').trim())) {
      const cipher = this.encryptValue(titleValue);
      entry.titleEnc = cipher.enc;
      entry.titleIv = cipher.iv;
      entry.titleTag = cipher.tag;
      entry.title = '';
      changed = true;
    }

    if ((!entry.usernameEnc || !entry.usernameIv || !entry.usernameTag || (entry.username || '').trim())) {
      const cipher = this.encryptOptionalValue(usernameValue);
      entry.usernameEnc = cipher.enc;
      entry.usernameIv = cipher.iv;
      entry.usernameTag = cipher.tag;
      entry.username = '';
      changed = true;
    }

    if ((!entry.uriEnc || !entry.uriIv || !entry.uriTag || (entry.uri || '').trim())) {
      const cipher = this.encryptOptionalValue(uriValue);
      entry.uriEnc = cipher.enc;
      entry.uriIv = cipher.iv;
      entry.uriTag = cipher.tag;
      entry.uri = '';
      changed = true;
    }

    if (changed) {
      await entry.save();
    }
  }

  private async migrateAllLegacyEntries(): Promise<void> {
    const needsMigrationFilter = {
      $or: [
        { title: { $ne: '' } },
        { username: { $ne: '' } },
        { uri: { $ne: '' } },
        { titleEnc: { $exists: false } },
        { titleIv: { $exists: false } },
        { titleTag: { $exists: false } }
      ]
    };

    const cursor = this.vaultModel.find(needsMigrationFilter).cursor();
    for await (const entry of cursor) {
      await this.migrateLegacyEntryIfNeeded(entry);
    }
  }

  private encryptValue(value: string): { enc: string; iv: string; tag: string } {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]).toString('base64');
    return {
      enc,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64')
    };
  }

  private decryptValue(enc: string, iv: string, tag: string): string {
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(enc, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      throw new UnauthorizedException('Vault secret cannot be decrypted');
    }
  }

  private scorePassword(password: string): number {
    if (!password) {
      return 0;
    }
    const hasLower = /[a-z]/.test(password);
    const hasUpper = /[A-Z]/.test(password);
    const hasDigit = /[0-9]/.test(password);
    const hasSymbol = /[^a-zA-Z0-9]/.test(password);
    const categories = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;

    let score = 0;
    if (password.length >= 10) score += 1;
    if (password.length >= 14) score += 1;
    if (categories >= 3) score += 1;
    if (password.length >= 20 && categories === 4) score += 1;
    return Math.max(0, Math.min(4, score));
  }

  private levelFromScore(score: number): VaultPasswordCheckLevel {
    if (score <= 1) return 'weak';
    if (score === 2) return 'medium';
    if (score === 3) return 'strong';
    return 'very-strong';
  }

  private passwordFingerprint(password: string): string {
    let hash = 2166136261;
    for (let index = 0; index < password.length; index += 1) {
      hash ^= password.charCodeAt(index);
      hash +=
        (hash << 1) +
        (hash << 4) +
        (hash << 7) +
        (hash << 8) +
        (hash << 24);
    }
    return `${password.length}:${(hash >>> 0).toString(16)}`;
  }
}
