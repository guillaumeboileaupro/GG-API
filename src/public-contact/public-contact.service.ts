import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as nodemailer from 'nodemailer';
import { appConfig } from '../common/config';
import { PublicContactSubmitDto } from './dto/public-contact-submit.dto';
import { PublicContactMessage, PublicContactMessageDocument } from './schemas/public-contact-message.schema';

type PublicCvContactConfig = {
  email?: string;
  linkedinUrl?: string;
  researchGateUrl?: string;
  orcidId?: string;
  orcidUrl?: string;
  githubUrl?: string;
};

@Injectable()
export class PublicContactService {
  private readonly requestByIp = new Map<string, number[]>();

  constructor(
    @InjectModel(PublicContactMessage.name)
    private readonly contactModel: Model<PublicContactMessageDocument>
  ) {}

  getPublicInfo() {
    const email = this.normalizeEmail(appConfig.contactPublicEmail);
    const linkedinUrl = this.normalizeUrl(appConfig.contactPublicLinkedin) || this.normalizeUrl(appConfig.cvLinkedinUrl);
    const researchGateUrl = this.normalizeUrl(appConfig.cvResearchGateUrl);
    const orcidId = this.normalizeOrcidId(appConfig.cvOrcidId);
    const orcidUrl = orcidId ? `https://orcid.org/${orcidId}` : '';
    const githubUrl = this.resolveGithubUrl(
      appConfig.contactPublicGithub,
      appConfig.cvGithubUrl,
      appConfig.cvGithubUsername
    );

    const cv: PublicCvContactConfig = {
      email: email || undefined,
      linkedinUrl: linkedinUrl || undefined,
      researchGateUrl: researchGateUrl || undefined,
      orcidId: orcidId || undefined,
      orcidUrl: orcidUrl || undefined,
      githubUrl: githubUrl || undefined
    };

    return {
      email,
      phone: appConfig.contactPublicPhone || '',
      location: appConfig.contactPublicLocation || '',
      availability: appConfig.contactPublicAvailability || '',
      github: githubUrl,
      linkedin: linkedinUrl,
      researchGate: researchGateUrl,
      orcidId,
      orcidUrl,
      cv
    };
  }

  async submit(payload: PublicContactSubmitDto, clientIp: string, userAgent: string) {
    this.enforceRateLimit(clientIp);

    const sanitized = {
      name: this.sanitize(payload.name, 120),
      email: this.sanitize(payload.email, 200),
      subject: this.sanitize(payload.subject, 200),
      message: this.sanitize(payload.message, 5000, true)
    };

    const created = new this.contactModel({
      ...sanitized,
      ip: this.sanitize(clientIp, 120),
      userAgent: this.sanitize(userAgent, 500),
      delivered: false,
      deliveryError: ''
    });

    let delivered = false;
    let deliveryError = '';

    try {
      if (appConfig.smtpHost && appConfig.contactTo) {
        await this.sendMail(sanitized);
        delivered = true;
      }
    } catch {
      delivered = false;
      deliveryError = 'smtp_send_failed';
    }

    created.delivered = delivered;
    created.deliveryError = deliveryError;
    await created.save();

    return {
      ok: true,
      stored: true,
      delivered
    };
  }

  private async sendMail(payload: { name: string; email: string; subject: string; message: string }) {
    const transporter = nodemailer.createTransport({
      host: appConfig.smtpHost,
      port: appConfig.smtpPort,
      secure: appConfig.smtpSecure,
      auth: appConfig.smtpUser ? { user: appConfig.smtpUser, pass: appConfig.smtpPass } : undefined
    });

    const text = [
      `Name: ${payload.name}`,
      `Email: ${payload.email}`,
      `Subject: ${payload.subject}`,
      '',
      payload.message
    ].join('\n');

    const html = [
      `<p><strong>Name:</strong> ${this.escapeHtml(payload.name)}</p>`,
      `<p><strong>Email:</strong> ${this.escapeHtml(payload.email)}</p>`,
      `<p><strong>Subject:</strong> ${this.escapeHtml(payload.subject)}</p>`,
      `<p><strong>Message:</strong></p>`,
      `<pre style=\"white-space:pre-wrap;font-family:inherit\">${this.escapeHtml(payload.message)}</pre>`
    ].join('');

    await transporter.sendMail({
      from: appConfig.smtpFrom,
      to: appConfig.contactTo,
      replyTo: payload.email,
      subject: `[Contact] ${payload.subject}`,
      text,
      html
    });
  }

  private enforceRateLimit(ip: string) {
    const key = ip || 'unknown';
    const now = Date.now();
    const windowMs = appConfig.contactRateLimitWindowMs;
    const max = appConfig.contactRateLimitMax;

    const recent = (this.requestByIp.get(key) || []).filter((timestamp) => now - timestamp < windowMs);
    if (recent.length >= max) {
      throw new HttpException('Too many contact requests. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    this.requestByIp.set(key, recent);
  }

  private sanitize(value: string, maxLength: number, allowNewLine = false) {
    const base = String(value || '')
      .replace(/\u0000/g, '')
      .replace(/[<>]/g, '')
      .trim();
    const normalized = allowNewLine ? base.replace(/\r/g, '') : base.replace(/\s+/g, ' ');
    return normalized.slice(0, maxLength);
  }

  private escapeHtml(value: string) {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private normalizeEmail(value: string) {
    const trimmed = String(value || '').trim();
    if (!trimmed) return '';
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : '';
  }

  private normalizeUrl(value: string) {
    const trimmed = String(value || '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) return `https://${trimmed}`;
    return '';
  }

  private normalizeOrcidId(value: string) {
    const trimmed = String(value || '').trim();
    if (!trimmed) return '';
    const match = trimmed.match(/(\d{4}-\d{4}-\d{4}-[\dX]{3,4})/i);
    return match?.[1]?.toUpperCase() || '';
  }

  private resolveGithubUrl(...values: string[]) {
    for (const value of values) {
      const trimmed = String(value || '').trim();
      if (!trimmed) continue;

      const fromUrl = this.normalizeUrl(trimmed);
      if (fromUrl) return fromUrl;

      const username = trimmed.replace(/^@/, '');
      if (/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(username)) {
        return `https://github.com/${username}`;
      }
    }
    return '';
  }
}
