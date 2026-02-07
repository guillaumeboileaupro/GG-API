import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { google, gmail_v1 } from 'googleapis';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { createReadStream, existsSync, mkdirSync, promises as fs } from 'fs';
import { join } from 'path';
import { appConfig } from '../common/config';
import { GoogleMailAuthService } from './google.service';
import { MailUpload, MailUploadDocument } from './schemas/mail-upload.schema';

type GmailAttachment = { attachmentId: string; filename: string; mimeType?: string | null; size?: number | null };
type MailAddressPayload = {
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  bodyText?: string;
  bodyHtml?: string;
  attachmentIds?: string[];
};
type ReplyPayload = MailAddressPayload & { messageId?: string; threadId?: string };
type ForwardPayload = MailAddressPayload & { messageId: string };
type ModifyPayload = {
  action:
    | 'markRead'
    | 'markUnread'
    | 'star'
    | 'unstar'
    | 'archive'
    | 'trash'
    | 'untrash'
    | 'delete'
    | 'applyLabels'
    | 'removeLabels';
  messageIds: string[];
  labelIds?: string[];
};
@Injectable()
export class GmailService {
  constructor(
    private readonly auth: GoogleMailAuthService,
    @InjectModel(MailUpload.name) private readonly uploadModel: Model<MailUploadDocument>
  ) {}

  async listLabels(ownerId: string, googleSub?: string) {
    const gmail = await this.getGmail(ownerId, googleSub);
    const resp = await gmail.users.labels.list({ userId: 'me' });
    return resp.data.labels ?? [];
  }

  async createLabel(
    ownerId: string,
    payload: { name: string; messageListVisibility?: string; labelListVisibility?: string },
    googleSub?: string
  ) {
    if (!payload.name) throw new BadRequestException('Label name required');
    const gmail = await this.getGmail(ownerId, googleSub);
    const resp = await gmail.users.labels.create({
      userId: 'me',
      requestBody: {
        name: payload.name,
        messageListVisibility: payload.messageListVisibility ?? 'show',
        labelListVisibility: payload.labelListVisibility ?? 'labelShow'
      }
    });
    return resp.data;
  }

  async listMessages(
    ownerId: string,
    params: { label?: string; pageToken?: string; q?: string; max?: number },
    googleSub?: string
  ) {
    const gmail = await this.getGmail(ownerId, googleSub);
    const maxResults = Math.max(1, Math.min(100, params.max ?? 20));
    const listResp = await gmail.users.messages.list({
      userId: 'me',
      labelIds: params.label ? [params.label] : undefined,
      pageToken: params.pageToken,
      q: params.q,
      maxResults
    });
    const messages = listResp.data.messages ?? [];
    const items = await Promise.all(
      messages.map(async (item) => {
        const detail = await gmail.users.messages.get({
          userId: 'me',
          id: item.id!,
          format: 'metadata',
          metadataHeaders: ['From', 'Subject', 'Date']
        });
        const payload = detail.data.payload;
        const labelIds = detail.data.labelIds ?? [];
        const headers = payload?.headers ?? [];
        const from = getHeader(headers, 'from');
        const subject = getHeader(headers, 'subject');
        const date = getHeader(headers, 'date');
        return {
          id: detail.data.id!,
          threadId: detail.data.threadId!,
          snippet: detail.data.snippet ?? '',
          from,
          subject,
          date,
          unread: labelIds.includes('UNREAD'),
          starred: labelIds.includes('STARRED'),
          hasAttachment: hasAttachment(payload),
          labelIds
        };
      })
    );
    return {
      items,
      nextPageToken: listResp.data.nextPageToken,
      resultSizeEstimate: listResp.data.resultSizeEstimate
    };
  }

  async getThread(ownerId: string, threadId: string, googleSub?: string) {
    const gmail = await this.getGmail(ownerId, googleSub);
    const resp = await gmail.users.threads.get({ userId: 'me', id: threadId, format: 'full' });
    const thread = resp.data;
    const messages = (thread.messages ?? []).map((message) => {
      const headers = message.payload?.headers ?? [];
      const from = getHeader(headers, 'from');
      const to = getHeader(headers, 'to');
      const cc = getHeader(headers, 'cc');
      const bcc = getHeader(headers, 'bcc');
      const subject = getHeader(headers, 'subject');
      const date = getHeader(headers, 'date');
      const { bodyText, bodyHtml, attachments } = extractBodies(message.payload);
      return {
        id: message.id!,
        threadId: message.threadId!,
        snippet: message.snippet ?? '',
        from,
        to,
        cc,
        bcc,
        subject,
        date,
        labelIds: message.labelIds ?? [],
        unread: (message.labelIds ?? []).includes('UNREAD'),
        starred: (message.labelIds ?? []).includes('STARRED'),
        bodyText,
        bodyHtml,
        attachments
      };
    });
    return { id: thread.id!, messages };
  }

  async getMessage(ownerId: string, messageId: string, googleSub?: string) {
    const gmail = await this.getGmail(ownerId, googleSub);
    const resp = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' });
    const message = resp.data;
    const headers = message.payload?.headers ?? [];
    const { bodyText, bodyHtml, attachments } = extractBodies(message.payload);
    return {
      id: message.id ?? '',
      threadId: message.threadId ?? '',
      snippet: message.snippet ?? '',
      from: getHeader(headers, 'from'),
      to: getHeader(headers, 'to'),
      cc: getHeader(headers, 'cc'),
      bcc: getHeader(headers, 'bcc'),
      subject: getHeader(headers, 'subject'),
      date: getHeader(headers, 'date'),
      headers: headers.map((header) => ({
        name: header.name ?? '',
        value: header.value ?? ''
      })),
      labelIds: message.labelIds ?? [],
      unread: (message.labelIds ?? []).includes('UNREAD'),
      starred: (message.labelIds ?? []).includes('STARRED'),
      bodyText,
      bodyHtml,
      attachments
    };
  }

  async send(ownerId: string, payload: MailAddressPayload, googleSub?: string) {
    const { client, email } = await this.auth.getAuthorizedClient(ownerId, googleSub);
    const gmail = google.gmail({ version: 'v1', auth: client });
    const attachments = await this.loadUploads(ownerId, payload.attachmentIds, true);
    const raw = buildMime({
      from: email,
      to: payload.to,
      cc: payload.cc,
      bcc: payload.bcc,
      subject: payload.subject,
      bodyText: payload.bodyText,
      bodyHtml: payload.bodyHtml,
      attachments
    });
    const resp = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw }
    });
    return resp.data;
  }

  async reply(ownerId: string, payload: ReplyPayload, googleSub?: string) {
    const { client, email } = await this.auth.getAuthorizedClient(ownerId, googleSub);
    const gmail = google.gmail({ version: 'v1', auth: client });
    const message = payload.messageId
      ? await gmail.users.messages.get({ userId: 'me', id: payload.messageId, format: 'metadata' })
      : null;
    const headers = message?.data.payload?.headers ?? [];
    const subject = payload.subject || replySubject(getHeader(headers, 'subject'));
    const inReplyTo = getHeader(headers, 'message-id');
    const references = getHeader(headers, 'references');
    const attachments = await this.loadUploads(ownerId, payload.attachmentIds, true);
    const raw = buildMime({
      from: email,
      to: payload.to,
      cc: payload.cc,
      bcc: payload.bcc,
      subject,
      bodyText: payload.bodyText,
      bodyHtml: payload.bodyHtml,
      inReplyTo,
      references,
      attachments
    });
    const resp = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw, threadId: payload.threadId }
    });
    return resp.data;
  }

  async forward(ownerId: string, payload: ForwardPayload, googleSub?: string) {
    const { client, email } = await this.auth.getAuthorizedClient(ownerId, googleSub);
    const gmail = google.gmail({ version: 'v1', auth: client });
    const original = await gmail.users.messages.get({ userId: 'me', id: payload.messageId, format: 'full' });
    const headers = original.data.payload?.headers ?? [];
    const subject = payload.subject || forwardSubject(getHeader(headers, 'subject'));
    const originalBodies = extractBodies(original.data.payload);
    const attachments = await this.loadUploads(ownerId, payload.attachmentIds, true);
    const raw = buildMime({
      from: email,
      to: payload.to,
      cc: payload.cc,
      bcc: payload.bcc,
      subject,
      bodyText: payload.bodyText || originalBodies.bodyText,
      bodyHtml: payload.bodyHtml || originalBodies.bodyHtml,
      attachments
    });
    const resp = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw }
    });
    return resp.data;
  }

  async modify(ownerId: string, payload: ModifyPayload, googleSub?: string) {
    const gmail = await this.getGmail(ownerId, googleSub);
    const { action, messageIds, labelIds } = payload;
    const addLabels: string[] = [];
    const removeLabels: string[] = [];
    switch (action) {
      case 'markRead':
        removeLabels.push('UNREAD');
        break;
      case 'markUnread':
        addLabels.push('UNREAD');
        break;
      case 'star':
        addLabels.push('STARRED');
        break;
      case 'unstar':
        removeLabels.push('STARRED');
        break;
      case 'archive':
        removeLabels.push('INBOX');
        break;
      case 'trash':
        await gmail.users.messages.trash({ userId: 'me', id: messageIds[0] });
        return { ok: true };
      case 'untrash':
        await gmail.users.messages.untrash({ userId: 'me', id: messageIds[0] });
        return { ok: true };
      case 'delete':
        await gmail.users.messages.delete({ userId: 'me', id: messageIds[0] });
        return { ok: true };
      case 'applyLabels':
        addLabels.push(...(labelIds || []));
        break;
      case 'removeLabels':
        removeLabels.push(...(labelIds || []));
        break;
      default:
        break;
    }
    const resp = await gmail.users.messages.batchModify({
      userId: 'me',
      requestBody: { ids: messageIds, addLabelIds: addLabels, removeLabelIds: removeLabels }
    });
    return resp.data;
  }

  async listDrafts(ownerId: string, googleSub?: string) {
    const gmail = await this.getGmail(ownerId, googleSub);
    const resp = await gmail.users.drafts.list({ userId: 'me', maxResults: 20 });
    const drafts = resp.data.drafts ?? [];
    const items = await Promise.all(
      drafts.map(async (draft) => {
        const detail = await gmail.users.drafts.get({ userId: 'me', id: draft.id! });
        const message = detail.data.message;
        const headers = message?.payload?.headers ?? [];
        return {
          id: detail.data.id!,
          message: {
            id: message?.id ?? '',
            threadId: message?.threadId ?? '',
            snippet: message?.snippet ?? '',
            from: getHeader(headers, 'from'),
            subject: getHeader(headers, 'subject'),
            date: getHeader(headers, 'date')
          }
        };
      })
    );
    return items;
  }

  async getDraft(ownerId: string, draftId: string, googleSub?: string) {
    const gmail = await this.getGmail(ownerId, googleSub);
    const detail = await gmail.users.drafts.get({ userId: 'me', id: draftId, format: 'full' });
    const message = detail.data.message;
    if (!message) throw new NotFoundException('Draft not found');
    const headers = message.payload?.headers ?? [];
    const { bodyText, bodyHtml, attachments } = extractBodies(message.payload);
    return {
      id: detail.data.id!,
      message: {
        id: message.id ?? '',
        threadId: message.threadId ?? '',
        snippet: message.snippet ?? '',
        from: getHeader(headers, 'from'),
        to: getHeader(headers, 'to'),
        cc: getHeader(headers, 'cc'),
        bcc: getHeader(headers, 'bcc'),
        subject: getHeader(headers, 'subject'),
        date: getHeader(headers, 'date'),
        bodyText,
        bodyHtml,
        attachments
      }
    };
  }

  async createDraft(ownerId: string, payload: MailAddressPayload, googleSub?: string) {
    const { client, email } = await this.auth.getAuthorizedClient(ownerId, googleSub);
    const gmail = google.gmail({ version: 'v1', auth: client });
    const attachments = await this.loadUploads(ownerId, payload.attachmentIds, false);
    const raw = buildMime({
      from: email,
      to: payload.to,
      cc: payload.cc,
      bcc: payload.bcc,
      subject: payload.subject,
      bodyText: payload.bodyText,
      bodyHtml: payload.bodyHtml,
      attachments
    });
    const resp = await gmail.users.drafts.create({ userId: 'me', requestBody: { message: { raw } } });
    return resp.data;
  }

  async updateDraft(ownerId: string, draftId: string, payload: MailAddressPayload, googleSub?: string) {
    const { client, email } = await this.auth.getAuthorizedClient(ownerId, googleSub);
    const gmail = google.gmail({ version: 'v1', auth: client });
    const attachments = await this.loadUploads(ownerId, payload.attachmentIds, false);
    const raw = buildMime({
      from: email,
      to: payload.to,
      cc: payload.cc,
      bcc: payload.bcc,
      subject: payload.subject,
      bodyText: payload.bodyText,
      bodyHtml: payload.bodyHtml,
      attachments
    });
    const resp = await gmail.users.drafts.update({
      userId: 'me',
      id: draftId,
      requestBody: { message: { raw } }
    });
    return resp.data;
  }

  async sendDraft(ownerId: string, draftId: string, googleSub?: string) {
    const gmail = await this.getGmail(ownerId, googleSub);
    const resp = await gmail.users.drafts.send({ userId: 'me', requestBody: { id: draftId } });
    return resp.data;
  }

  async deleteDraft(ownerId: string, draftId: string, googleSub?: string) {
    const gmail = await this.getGmail(ownerId, googleSub);
    await gmail.users.drafts.delete({ userId: 'me', id: draftId });
    return { ok: true };
  }

  async downloadAttachment(ownerId: string, messageId: string, attachmentId: string, googleSub?: string) {
    const gmail = await this.getGmail(ownerId, googleSub);
    const resp = await gmail.users.messages.attachments.get({
      userId: 'me',
      messageId,
      id: attachmentId
    });
    const data = resp.data.data;
    if (!data) throw new NotFoundException('Attachment not found');
    return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  }

  async saveUpload(ownerId: string, file: Express.Multer.File) {
    if (!file) throw new BadRequestException('File missing');
    const doc = new this.uploadModel({
      ownerId: new Types.ObjectId(ownerId),
      filename: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
      path: file.path
    });
    const saved = await doc.save();
    return {
      id: saved._id.toString(),
      filename: saved.filename,
      mimeType: saved.mimeType,
      size: saved.size
    };
  }

  private async getGmail(ownerId: string, googleSub?: string) {
    const { client } = await this.auth.getAuthorizedClient(ownerId, googleSub);
    return google.gmail({ version: 'v1', auth: client });
  }

  private async loadUploads(ownerId: string, attachmentIds?: string[], removeAfter?: boolean) {
    if (!attachmentIds || !attachmentIds.length) return [];
    const docs = await this.uploadModel
      .find({ ownerId: new Types.ObjectId(ownerId), _id: { $in: attachmentIds } })
      .exec();
    const attachments = await Promise.all(
      docs.map(async (doc) => {
        const data = await fs.readFile(doc.path);
        return {
          filename: doc.filename,
          mimeType: doc.mimeType,
          content: data.toString('base64')
        };
      })
    );
    if (removeAfter) {
      await Promise.all(
        docs.map(async (doc) => {
          await fs.unlink(doc.path).catch(() => undefined);
          await doc.deleteOne();
        })
      );
    }
    return attachments;
  }
}

function getHeader(headers: Array<{ name?: string | null; value?: string | null }>, name: string) {
  const target = name.toLowerCase();
  const header = headers.find((item) => (item.name ?? '').toLowerCase() === target);
  return header?.value ?? '';
}

function hasAttachment(payload?: gmail_v1.Schema$MessagePart | null) {
  if (!payload) return false;
  const parts = payload.parts ?? [];
  for (const part of parts) {
    if (part.filename) return true;
    if (part.parts && hasAttachment(part)) return true;
  }
  return false;
}

function extractBodies(payload?: gmail_v1.Schema$MessagePart | null) {
  const attachments: GmailAttachment[] = [];
  let bodyText = '';
  let bodyHtml = '';

  const walk = (part: gmail_v1.Schema$MessagePart) => {
    if (!part) return;
    if (part.parts) {
      part.parts.forEach(walk);
    }
    const mimeType = part.mimeType;
    const data = part.body?.data;
    if (mimeType === 'text/plain' && data) {
      bodyText = decodeBase64Url(data);
    }
    if (mimeType === 'text/html' && data) {
      bodyHtml = decodeBase64Url(data);
    }
    if (part.filename && part.body?.attachmentId) {
      attachments.push({
        attachmentId: part.body.attachmentId,
        filename: part.filename,
        mimeType: part.mimeType,
        size: part.body.size
      });
    }
  };
  if (payload) {
    walk(payload);
  }
  return { bodyText, bodyHtml, attachments };
}

function decodeBase64Url(data: string) {
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function buildMime(options: {
  from: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  bodyText?: string;
  bodyHtml?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: Array<{ filename: string; mimeType: string; content: string }>;
}) {
  const boundaryMixed = `mix_${randomId()}`;
  const boundaryAlt = `alt_${randomId()}`;
  const lines: string[] = [];
  lines.push(`From: ${options.from}`);
  if (options.to?.length) lines.push(`To: ${options.to.join(', ')}`);
  if (options.cc?.length) lines.push(`Cc: ${options.cc.join(', ')}`);
  if (options.bcc?.length) lines.push(`Bcc: ${options.bcc.join(', ')}`);
  if (options.subject) lines.push(`Subject: ${options.subject}`);
  if (options.inReplyTo) lines.push(`In-Reply-To: ${options.inReplyTo}`);
  if (options.references) lines.push(`References: ${options.references}`);
  lines.push('MIME-Version: 1.0');

  const hasAttachments = options.attachments && options.attachments.length;
  if (hasAttachments) {
    lines.push(`Content-Type: multipart/mixed; boundary="${boundaryMixed}"`);
    lines.push('');
    lines.push(`--${boundaryMixed}`);
  }

  lines.push(`Content-Type: multipart/alternative; boundary="${boundaryAlt}"`);
  lines.push('');
  lines.push(`--${boundaryAlt}`);
  lines.push('Content-Type: text/plain; charset="UTF-8"');
  lines.push('Content-Transfer-Encoding: base64');
  lines.push('');
  lines.push(Buffer.from(options.bodyText || '').toString('base64'));
  lines.push('');
  lines.push(`--${boundaryAlt}`);
  lines.push('Content-Type: text/html; charset="UTF-8"');
  lines.push('Content-Transfer-Encoding: base64');
  lines.push('');
  lines.push(Buffer.from(options.bodyHtml || options.bodyText || '').toString('base64'));
  lines.push('');
  lines.push(`--${boundaryAlt}--`);

  if (hasAttachments) {
    for (const attachment of options.attachments!) {
      lines.push(`--${boundaryMixed}`);
      lines.push(`Content-Type: ${attachment.mimeType}; name="${attachment.filename}"`);
      lines.push('Content-Transfer-Encoding: base64');
      lines.push(`Content-Disposition: attachment; filename="${attachment.filename}"`);
      lines.push('');
      lines.push(attachment.content);
      lines.push('');
    }
    lines.push(`--${boundaryMixed}--`);
  }

  const raw = lines.join('\r\n');
  return Buffer.from(raw).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
}

function randomId() {
  return Math.random().toString(36).slice(2);
}

function replySubject(subject?: string) {
  if (!subject) return 'Re:';
  return subject.toLowerCase().startsWith('re:') ? subject : `Re: ${subject}`;
}

function forwardSubject(subject?: string) {
  if (!subject) return 'Fwd:';
  return subject.toLowerCase().startsWith('fwd:') ? subject : `Fwd: ${subject}`;
}
