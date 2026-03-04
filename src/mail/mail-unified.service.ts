import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { createTransport } from 'nodemailer';
import * as fs from 'fs';
import { GmailService } from './gmail.service';
import { MailAccountsService } from './mail-accounts.service';
import { ImapService } from './imap.service';
import { MailUpload, MailUploadDocument } from './schemas/mail-upload.schema';
import { MailSendDto } from './dto/mail-send.dto';
import { MailReplyDto } from './dto/mail-reply.dto';
import { MailForwardDto } from './dto/mail-forward.dto';
import { MailModifyDto } from './dto/mail-modify.dto';
import { MailDraftDto } from './dto/mail-draft.dto';

type MailTransportPayload = {
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  bodyText?: string;
  bodyHtml?: string;
  attachmentIds?: string[];
};
type MailAccount = Awaited<ReturnType<MailAccountsService['getAccount']>>;

@Injectable()
export class MailUnifiedService {
  constructor(
    private readonly accounts: MailAccountsService,
    private readonly gmail: GmailService,
    private readonly imap: ImapService,
    @InjectModel(MailUpload.name) private readonly uploadModel: Model<MailUploadDocument>
  ) {}

  async listLabels(ownerId: string, accountId?: string) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider === 'gmail') {
      return this.gmail.listLabels(ownerId, account.googleSub);
    }
    return this.imap.listMailboxes(ownerId, account);
  }

  async createLabel(ownerId: string, accountId: string | undefined, payload: { name: string }) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider !== 'gmail') {
      throw new NotFoundException('Labels not supported');
    }
    return this.gmail.createLabel(ownerId, payload, account.googleSub);
  }

  async listMessages(ownerId: string, accountId?: string, params?: { label?: string; pageToken?: string; q?: string }) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider === 'gmail') {
      return this.gmail.listMessages(ownerId, { label: params?.label, pageToken: params?.pageToken, q: params?.q }, account.googleSub);
    }
    return this.imap.listMessages(ownerId, account, { mailbox: params?.label || 'INBOX' });
  }

  async getThread(ownerId: string, accountId: string | undefined, threadId: string) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider === 'gmail') {
      return this.gmail.getThread(ownerId, threadId, account.googleSub);
    }
    return this.imap.getThread(ownerId, account, threadId);
  }

  async send(ownerId: string, accountId: string | undefined, payload: MailSendDto) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider === 'gmail') {
      return this.gmail.send(ownerId, payload, account.googleSub);
    }
    return this.sendViaSmtp(ownerId, account, payload);
  }

  private async sendViaSmtp(ownerId: string, account: MailAccount, payload: MailTransportPayload) {
    const attachments = await this.loadUploads(ownerId, payload.attachmentIds, true);
    const transport = createTransport(await this.imap.getSmtpConfig(ownerId, account));
    await transport.sendMail({
      from: account.email,
      to: payload.to,
      cc: payload.cc,
      bcc: payload.bcc,
      subject: payload.subject,
      text: payload.bodyText,
      html: payload.bodyHtml,
      attachments
    });
    return { ok: true };
  }

  async reply(ownerId: string, accountId: string | undefined, payload: MailReplyDto) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider === 'gmail') {
      return this.gmail.reply(ownerId, payload, account.googleSub);
    }
    return this.sendViaSmtp(ownerId, account, payload);
  }

  async forward(ownerId: string, accountId: string | undefined, payload: MailForwardDto) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider === 'gmail') {
      return this.gmail.forward(ownerId, payload, account.googleSub);
    }
    return this.sendViaSmtp(ownerId, account, payload);
  }

  async modify(ownerId: string, accountId: string | undefined, payload: MailModifyDto) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider === 'gmail') {
      return this.gmail.modify(ownerId, payload, account.googleSub);
    }
    return this.imap.modifyMessage(ownerId, account, payload);
  }

  async listDrafts(ownerId: string, accountId?: string) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider !== 'gmail') {
      return [];
    }
    return this.gmail.listDrafts(ownerId, account.googleSub);
  }

  async getDraft(ownerId: string, accountId: string | undefined, id: string) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider !== 'gmail') {
      throw new NotFoundException('Draft not found');
    }
    return this.gmail.getDraft(ownerId, id, account.googleSub);
  }

  async createDraft(ownerId: string, accountId: string | undefined, payload: MailDraftDto) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider !== 'gmail') {
      throw new NotFoundException('Draft not supported');
    }
    return this.gmail.createDraft(ownerId, payload, account.googleSub);
  }

  async updateDraft(ownerId: string, accountId: string | undefined, id: string, payload: MailDraftDto) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider !== 'gmail') {
      throw new NotFoundException('Draft not supported');
    }
    return this.gmail.updateDraft(ownerId, id, payload, account.googleSub);
  }

  async sendDraft(ownerId: string, accountId: string | undefined, id: string) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider !== 'gmail') {
      throw new NotFoundException('Draft not supported');
    }
    return this.gmail.sendDraft(ownerId, id, account.googleSub);
  }

  async deleteDraft(ownerId: string, accountId: string | undefined, id: string) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider !== 'gmail') {
      throw new NotFoundException('Draft not supported');
    }
    return this.gmail.deleteDraft(ownerId, id, account.googleSub);
  }

  async downloadAttachment(ownerId: string, accountId: string | undefined, messageId: string, attachmentId: string) {
    const account = await this.accounts.getAccount(ownerId, accountId);
    if (account.provider !== 'gmail') {
      throw new NotFoundException('Attachment not supported');
    }
    return this.gmail.downloadAttachment(ownerId, messageId, attachmentId, account.googleSub);
  }

  private async loadUploads(ownerId: string, attachmentIds?: string[], removeAfter?: boolean) {
    if (!attachmentIds || !attachmentIds.length) return [];
    const docs = await this.uploadModel
      .find({ ownerId: new Types.ObjectId(ownerId), _id: { $in: attachmentIds } })
      .exec();
    const attachments = await Promise.all(
      docs.map(async (doc) => {
        const data = await fs.promises.readFile(doc.path);
        return {
          filename: doc.filename,
          content: data,
          contentType: doc.mimeType
        };
      })
    );
    if (removeAfter) {
      await Promise.all(
        docs.map(async (doc) => {
          await fs.promises.unlink(doc.path).catch(() => undefined);
          await doc.deleteOne();
        })
      );
    }
    return attachments;
  }
}
