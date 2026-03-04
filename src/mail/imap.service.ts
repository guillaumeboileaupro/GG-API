import { Injectable } from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import { createTransport } from 'nodemailer';
import { simpleParser } from 'mailparser';
import { MailAccountsService } from './mail-accounts.service';
import type { MailAccountDocument } from './schemas/mail-account.schema';

type ListMessagesParams = {
  mailbox: string;
  limit?: number;
};

@Injectable()
export class ImapService {
  constructor(private readonly accounts: MailAccountsService) {}

  async listMailboxes(ownerId: string, account: MailAccountDocument) {
    return this.withClient(ownerId, account, async (client) => {
      const boxes = await client.list();
      return boxes.map((box) => ({
        id: box.path,
        name: box.path,
        type: 'user'
      }));
    });
  }

  async listMessages(ownerId: string, account: MailAccountDocument, params: ListMessagesParams) {
    const mailbox = params.mailbox || 'INBOX';
    const limit = Math.max(1, Math.min(50, params.limit ?? 20));
    return this.withClient(ownerId, account, async (client) => {
      await client.mailboxOpen(mailbox);
      const messageUids = await client.search({ all: true });
      const latest = Array.isArray(messageUids) ? messageUids.slice(-limit).reverse() : [];
      const items: Array<{
        id: string;
        threadId: string;
        snippet?: string;
        from?: string;
        subject?: string;
        date?: string;
        unread?: boolean;
        starred?: boolean;
        hasAttachment?: boolean;
      }> = [];
      for await (const msg of client.fetch(latest, { uid: true, envelope: true, flags: true, internalDate: true })) {
        if (!msg) continue;
        const uid = msg.uid?.toString() ?? '';
        const from = msg.envelope?.from?.[0];
        const fromValue = from ? `${from.name ?? ''} ${from.address ?? ''}`.trim() : '';
        const internalDate = msg.internalDate ? new Date(msg.internalDate) : undefined;
        items.push({
          id: this.formatMessageId(mailbox, uid),
          threadId: this.formatMessageId(mailbox, uid),
          snippet: msg.envelope?.subject ?? '',
          from: fromValue,
          subject: msg.envelope?.subject ?? '',
          date: internalDate ? internalDate.toISOString() : undefined,
          unread: msg.flags?.has ? !msg.flags.has('\\Seen') : undefined,
          starred: msg.flags?.has ? msg.flags.has('\\Flagged') : undefined,
          hasAttachment: false
        });
      }
      return { items };
    });
  }

  async getThread(ownerId: string, account: MailAccountDocument, threadId: string) {
    const parsed = this.parseMessageId(threadId);
    const mailbox = parsed.mailbox || 'INBOX';
    const uid = parsed.uid;
    if (!uid) {
      return { id: threadId, messages: [] };
    }
    return this.withClient(ownerId, account, async (client) => {
      await client.mailboxOpen(mailbox);
      const msg = await client.fetchOne(uid, { uid: true, envelope: true, flags: true, source: true });
      if (!msg || !(msg as { source?: JsonValue }).source) {
        return { id: threadId, messages: [] };
      }
      const parsedMsg = await simpleParser(msg.source);
      const from = parsedMsg.from?.text ?? '';
      const to = parsedMsg.to?.text ?? '';
      const cc = parsedMsg.cc?.text ?? '';
      const bcc = parsedMsg.bcc?.text ?? '';
      const bodyText = parsedMsg.text ?? '';
      const bodyHtml = parsedMsg.html ? String(parsedMsg.html) : '';
      const envelopeDate = msg.envelope?.date ? new Date(msg.envelope.date) : undefined;
      return {
        id: threadId,
        messages: [
          {
            id: this.formatMessageId(mailbox, String(uid)),
            threadId: this.formatMessageId(mailbox, String(uid)),
            from,
            to,
            cc,
            bcc,
            subject: parsedMsg.subject ?? msg.envelope?.subject ?? '',
            date: parsedMsg.date ? parsedMsg.date.toISOString() : envelopeDate?.toISOString(),
            unread: msg.flags?.has ? !msg.flags.has('\\Seen') : undefined,
            starred: msg.flags?.has ? msg.flags.has('\\Flagged') : undefined,
            bodyText,
            bodyHtml,
            attachments: []
          }
        ]
      };
    });
  }

  async modifyMessage(
    ownerId: string,
    account: MailAccountDocument,
    payload: { action: string; messageIds: string[] }
  ) {
    return this.withClient(ownerId, account, async (client) => {
      for (const id of payload.messageIds || []) {
        const parsed = this.parseMessageId(id);
        const mailbox = parsed.mailbox || 'INBOX';
        const uid = parsed.uid;
        if (!uid) continue;
        await client.mailboxOpen(mailbox);
        if (payload.action === 'markRead') {
          await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
        } else if (payload.action === 'markUnread') {
          await client.messageFlagsRemove(uid, ['\\Seen'], { uid: true });
        } else if (payload.action === 'star') {
          await client.messageFlagsAdd(uid, ['\\Flagged'], { uid: true });
        } else if (payload.action === 'unstar') {
          await client.messageFlagsRemove(uid, ['\\Flagged'], { uid: true });
        } else if (payload.action === 'trash') {
          try {
            await client.messageMove(uid, 'Trash', { uid: true });
          } catch {
            await client.messageFlagsAdd(uid, ['\\Deleted'], { uid: true });
          }
        }
      }
      return { ok: true };
    });
  }

  async getSmtpConfig(ownerId: string, account: MailAccountDocument) {
    const user = account.smtpUsername || account.username || '';
    const pass = this.accounts.decryptPassword(account, 'smtp');
    return {
      host: account.smtpHost || '',
      port: account.smtpPort ?? 587,
      secure: account.smtpSecure ?? false,
      auth: { user, pass }
    };
  }

  async testImapSmtpConnection(payload: {
    imap: { host: string; port: number; secure: boolean; username: string; password: string };
    smtp: { host: string; port: number; secure: boolean; username: string; password: string };
  }) {
    try {
      const client = new ImapFlow({
        host: payload.imap.host,
        port: payload.imap.port,
        secure: payload.imap.secure,
        auth: { user: payload.imap.username, pass: payload.imap.password }
      });
      await client.connect();
      await client.logout();
    } catch {
      return { ok: false, errorCode: 'imap_connection_failed' };
    }

    try {
      const transporter = createTransport({
        host: payload.smtp.host,
        port: payload.smtp.port,
        secure: payload.smtp.secure,
        auth: { user: payload.smtp.username, pass: payload.smtp.password }
      });
      await transporter.verify();
    } catch {
      return { ok: false, errorCode: 'smtp_connection_failed' };
    }

    return { ok: true };
  }

  private async withClient<T>(
    ownerId: string,
    account: MailAccountDocument,
    action: (client: ImapFlow) => Promise<T>
  ) {
    const user = account.username || '';
    const pass = this.accounts.decryptPassword(account, 'imap');
    const client = new ImapFlow({
      host: account.imapHost || '',
      port: account.imapPort ?? 993,
      secure: account.imapSecure ?? true,
      auth: { user, pass }
    });
    await client.connect();
    try {
      return await action(client);
    } finally {
      try {
        await client.logout();
      } catch {
        // ignore
      }
    }
  }

  private formatMessageId(mailbox: string, uid: string) {
    return `${mailbox}:${uid}`;
  }

  private parseMessageId(id: string) {
    const parts = id.split(':');
    if (parts.length === 2) {
      return { mailbox: parts[0], uid: Number(parts[1]) };
    }
    return { mailbox: 'INBOX', uid: Number(id) };
  }
}
