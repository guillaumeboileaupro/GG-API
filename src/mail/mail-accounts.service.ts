import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';
import { Model, Types } from 'mongoose';
import { appConfig } from '../common/config';
import { MailAccount, MailAccountDocument } from './schemas/mail-account.schema';
import { GoogleToken, GoogleTokenDocument } from './schemas/google-token.schema';

type EncryptedValue = { enc: string; iv: string; tag: string };

@Injectable()
export class MailAccountsService {
  constructor(
    @InjectModel(MailAccount.name) private readonly accountModel: Model<MailAccountDocument>,
    @InjectModel(GoogleToken.name) private readonly tokenModel: Model<GoogleTokenDocument>
  ) {}

  async list(ownerId: string) {
    let items = await this.accountModel
      .find({ ownerId: new Types.ObjectId(ownerId) })
      .sort({ isDefault: -1, createdAt: -1 })
      .exec();
    if (!items.length) {
      await this.ensureFromGoogleToken(ownerId);
      items = await this.accountModel
        .find({ ownerId: new Types.ObjectId(ownerId) })
        .sort({ isDefault: -1, createdAt: -1 })
        .exec();
    }
    return items.map((item) => this.toDto(item));
  }

  async createImap(ownerId: string, payload: {
    label?: string;
    email: string;
    username: string;
    password: string;
    imapHost: string;
    imapPort?: number;
    imapSecure?: boolean;
    smtpHost: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUsername?: string;
    smtpPassword?: string;
  }) {
    const label = payload.label?.trim() || payload.email;
    if (!payload.imapHost || !payload.smtpHost) {
      throw new BadRequestException('Missing IMAP/SMTP host');
    }
    const encrypted = this.encrypt(payload.password);
    const smtpPassword = payload.smtpPassword || payload.password;
    const smtpEncrypted = this.encrypt(smtpPassword);
    const isDefault = await this.isFirstAccount(ownerId);

    const created = new this.accountModel({
      ownerId: new Types.ObjectId(ownerId),
      provider: 'imap',
      label,
      email: payload.email,
      username: payload.username,
      imapHost: payload.imapHost,
      imapPort: payload.imapPort ?? 993,
      imapSecure: payload.imapSecure ?? true,
      smtpHost: payload.smtpHost,
      smtpPort: payload.smtpPort ?? 587,
      smtpSecure: payload.smtpSecure ?? false,
      smtpUsername: payload.smtpUsername || payload.username,
      passwordEnc: encrypted.enc,
      passwordIv: encrypted.iv,
      passwordTag: encrypted.tag,
      smtpPasswordEnc: smtpEncrypted.enc,
      smtpPasswordIv: smtpEncrypted.iv,
      smtpPasswordTag: smtpEncrypted.tag,
      isDefault
    });
    const saved = await created.save();
    if (isDefault) {
      await this.ensureSingleDefault(ownerId, saved._id.toString());
    }
    return this.toDto(saved);
  }

  async createImapSmtp(ownerId: string, payload: {
    label?: string;
    email: string;
    imap: { host: string; port: number; secure: boolean; username: string; password: string };
    smtp: { host: string; port: number; secure: boolean; username: string; password: string };
  }) {
    return this.createImap(ownerId, {
      label: payload.label,
      email: payload.email,
      username: payload.imap.username,
      password: payload.imap.password,
      imapHost: payload.imap.host,
      imapPort: payload.imap.port,
      imapSecure: payload.imap.secure,
      smtpHost: payload.smtp.host,
      smtpPort: payload.smtp.port,
      smtpSecure: payload.smtp.secure,
      smtpUsername: payload.smtp.username,
      smtpPassword: payload.smtp.password
    });
  }

  async upsertGmailAccount(ownerId: string, payload: { googleSub: string; email: string }) {
    const existing = await this.accountModel
      .findOne({ ownerId: new Types.ObjectId(ownerId), provider: 'gmail', googleSub: payload.googleSub })
      .exec();
    if (existing) {
      existing.email = payload.email;
      existing.label = payload.email;
      await existing.save();
      return this.toDto(existing);
    }
    const isDefault = await this.isFirstAccount(ownerId);
    const created = new this.accountModel({
      ownerId: new Types.ObjectId(ownerId),
      provider: 'gmail',
      label: payload.email,
      email: payload.email,
      googleSub: payload.googleSub,
      isDefault
    });
    const saved = await created.save();
    if (isDefault) {
      await this.ensureSingleDefault(ownerId, saved._id.toString());
    }
    return this.toDto(saved);
  }

  async setDefault(ownerId: string, id: string) {
    const account = await this.accountModel
      .findOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId) })
      .exec();
    if (!account) throw new NotFoundException('Account not found');
    await this.ensureSingleDefault(ownerId, id);
    account.isDefault = true;
    return this.toDto(account);
  }

  async remove(ownerId: string, id: string) {
    const account = await this.accountModel
      .findOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId) })
      .exec();
    if (!account) throw new NotFoundException('Account not found');
    await account.deleteOne();
  }

  async getAccount(ownerId: string, id?: string) {
    if (id) {
      const account = await this.accountModel
        .findOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId) })
        .exec();
      if (!account) throw new NotFoundException('Account not found');
      return account;
    }
    let account = await this.accountModel
      .findOne({ ownerId: new Types.ObjectId(ownerId) })
      .sort({ isDefault: -1, updatedAt: -1 })
      .exec();
    if (!account) {
      await this.ensureFromGoogleToken(ownerId);
      account = await this.accountModel
        .findOne({ ownerId: new Types.ObjectId(ownerId) })
        .sort({ isDefault: -1, updatedAt: -1 })
        .exec();
    }
    if (!account) throw new NotFoundException('Account not found');
    return account;
  }

  decryptPassword(account: MailAccountDocument, mode: 'imap' | 'smtp') {
    if (mode === 'smtp' && account.smtpPasswordEnc) {
      return this.decrypt({
        enc: account.smtpPasswordEnc || '',
        iv: account.smtpPasswordIv || '',
        tag: account.smtpPasswordTag || ''
      });
    }
    return this.decrypt({
      enc: account.passwordEnc || '',
      iv: account.passwordIv || '',
      tag: account.passwordTag || ''
    });
  }

  toDto(account: MailAccountDocument) {
    return {
      id: account._id.toString(),
      provider: account.provider,
      label: account.label,
      email: account.email,
      isDefault: account.isDefault ?? false
    };
  }

  private async isFirstAccount(ownerId: string) {
    const count = await this.accountModel.countDocuments({ ownerId: new Types.ObjectId(ownerId) }).exec();
    return count === 0;
  }

  private async ensureSingleDefault(ownerId: string, id: string) {
    await this.accountModel
      .updateMany({ ownerId: new Types.ObjectId(ownerId) }, { $set: { isDefault: false } })
      .exec();
    await this.accountModel
      .updateOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId) }, { $set: { isDefault: true } })
      .exec();
  }

  private async ensureFromGoogleToken(ownerId: string) {
    const token = await this.tokenModel
      .findOne({ ownerId: new Types.ObjectId(ownerId) })
      .sort({ updatedAt: -1 })
      .exec();
    if (!token) return;
    const existing = await this.accountModel
      .findOne({ ownerId: new Types.ObjectId(ownerId), provider: 'gmail', googleSub: token.googleSub })
      .exec();
    if (existing) return;
    const created = new this.accountModel({
      ownerId: new Types.ObjectId(ownerId),
      provider: 'gmail',
      label: token.email,
      email: token.email,
      googleSub: token.googleSub,
      isDefault: true
    });
    await created.save();
  }

  private encrypt(value: string): EncryptedValue {
    const iv = randomBytes(12);
    const key = scryptSync(appConfig.sessionSecret, 'mail_account', 32);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]).toString('base64');
    const tag = cipher.getAuthTag().toString('base64');
    return { enc, iv: iv.toString('base64'), tag };
  }

  private decrypt(value: EncryptedValue): string {
    if (!value.enc) return '';
    const key = scryptSync(appConfig.sessionSecret, 'mail_account', 32);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(value.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    const decoded = decipher.update(value.enc, 'base64', 'utf8') + decipher.final('utf8');
    return decoded;
  }
}
