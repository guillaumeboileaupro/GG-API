import { HttpException, HttpStatus } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { appConfig } from '../common/config';
import { PublicContactService } from './public-contact.service';

jest.mock('nodemailer', () => ({
  createTransport: jest.fn()
}));

type AnyObj = Record<string, any>;

describe('PublicContactService', () => {
  let service: PublicContactService;
  let savedDocs: AnyObj[];
  let contactModel: AnyObj;

  const originalContactPublicEmail = appConfig.contactPublicEmail;
  const originalContactPublicLinkedin = appConfig.contactPublicLinkedin;
  const originalCvLinkedinUrl = appConfig.cvLinkedinUrl;
  const originalCvResearchGateUrl = appConfig.cvResearchGateUrl;
  const originalCvOrcidId = appConfig.cvOrcidId;
  const originalContactPublicGithub = appConfig.contactPublicGithub;
  const originalCvGithubUrl = appConfig.cvGithubUrl;
  const originalCvGithubUsername = appConfig.cvGithubUsername;
  const originalContactPublicPhone = appConfig.contactPublicPhone;
  const originalContactPublicLocation = appConfig.contactPublicLocation;
  const originalContactPublicAvailability = appConfig.contactPublicAvailability;
  const originalSmtpHost = appConfig.smtpHost;
  const originalSmtpPort = appConfig.smtpPort;
  const originalSmtpSecure = appConfig.smtpSecure;
  const originalSmtpUser = appConfig.smtpUser;
  const originalSmtpPass = appConfig.smtpPass;
  const originalSmtpFrom = appConfig.smtpFrom;
  const originalContactTo = appConfig.contactTo;
  const originalContactRateLimitWindowMs = appConfig.contactRateLimitWindowMs;
  const originalContactRateLimitMax = appConfig.contactRateLimitMax;

  beforeEach(() => {
    savedDocs = [];
    contactModel = function ContactModel(this: AnyObj, payload: AnyObj) {
      Object.assign(this, payload);
      this.save = jest.fn().mockImplementation(async () => {
        savedDocs.push({ ...this });
        return this;
      });
    };

    service = new PublicContactService(contactModel as any);

    appConfig.contactPublicEmail = originalContactPublicEmail;
    appConfig.contactPublicLinkedin = originalContactPublicLinkedin;
    appConfig.cvLinkedinUrl = originalCvLinkedinUrl;
    appConfig.cvResearchGateUrl = originalCvResearchGateUrl;
    appConfig.cvOrcidId = originalCvOrcidId;
    appConfig.contactPublicGithub = originalContactPublicGithub;
    appConfig.cvGithubUrl = originalCvGithubUrl;
    appConfig.cvGithubUsername = originalCvGithubUsername;
    appConfig.contactPublicPhone = originalContactPublicPhone;
    appConfig.contactPublicLocation = originalContactPublicLocation;
    appConfig.contactPublicAvailability = originalContactPublicAvailability;
    appConfig.smtpHost = originalSmtpHost;
    appConfig.smtpPort = originalSmtpPort;
    appConfig.smtpSecure = originalSmtpSecure;
    appConfig.smtpUser = originalSmtpUser;
    appConfig.smtpPass = originalSmtpPass;
    appConfig.smtpFrom = originalSmtpFrom;
    appConfig.contactTo = originalContactTo;
    appConfig.contactRateLimitWindowMs = originalContactRateLimitWindowMs;
    appConfig.contactRateLimitMax = originalContactRateLimitMax;

    (nodemailer.createTransport as jest.Mock).mockReset();
  });

  afterEach(() => {
    appConfig.contactPublicEmail = originalContactPublicEmail;
    appConfig.contactPublicLinkedin = originalContactPublicLinkedin;
    appConfig.cvLinkedinUrl = originalCvLinkedinUrl;
    appConfig.cvResearchGateUrl = originalCvResearchGateUrl;
    appConfig.cvOrcidId = originalCvOrcidId;
    appConfig.contactPublicGithub = originalContactPublicGithub;
    appConfig.cvGithubUrl = originalCvGithubUrl;
    appConfig.cvGithubUsername = originalCvGithubUsername;
    appConfig.contactPublicPhone = originalContactPublicPhone;
    appConfig.contactPublicLocation = originalContactPublicLocation;
    appConfig.contactPublicAvailability = originalContactPublicAvailability;
    appConfig.smtpHost = originalSmtpHost;
    appConfig.smtpPort = originalSmtpPort;
    appConfig.smtpSecure = originalSmtpSecure;
    appConfig.smtpUser = originalSmtpUser;
    appConfig.smtpPass = originalSmtpPass;
    appConfig.smtpFrom = originalSmtpFrom;
    appConfig.contactTo = originalContactTo;
    appConfig.contactRateLimitWindowMs = originalContactRateLimitWindowMs;
    appConfig.contactRateLimitMax = originalContactRateLimitMax;
    jest.clearAllMocks();
  });

  it('normalizes public contact info and derives fallback URLs safely', () => {
    appConfig.contactPublicEmail = ' public@example.com ';
    appConfig.contactPublicLinkedin = '';
    appConfig.cvLinkedinUrl = 'linkedin.com/in/example';
    appConfig.cvResearchGateUrl = 'researchgate.net/profile/example';
    appConfig.cvOrcidId = 'ORCID: 0000-0001-2345-678X';
    appConfig.contactPublicGithub = ' @ggproject ';
    appConfig.cvGithubUrl = '';
    appConfig.cvGithubUsername = '';
    appConfig.contactPublicPhone = '+33 123456789';
    appConfig.contactPublicLocation = 'Paris';
    appConfig.contactPublicAvailability = 'Open to work';

    expect(service.getPublicInfo()).toEqual({
      email: 'public@example.com',
      phone: '+33 123456789',
      location: 'Paris',
      availability: 'Open to work',
      github: 'https://github.com/ggproject',
      linkedin: 'https://linkedin.com/in/example',
      researchGate: 'https://researchgate.net/profile/example',
      orcidId: '0000-0001-2345-678X',
      orcidUrl: 'https://orcid.org/0000-0001-2345-678X',
      cv: {
        email: 'public@example.com',
        linkedinUrl: 'https://linkedin.com/in/example',
        researchGateUrl: 'https://researchgate.net/profile/example',
        orcidId: '0000-0001-2345-678X',
        orcidUrl: 'https://orcid.org/0000-0001-2345-678X',
        githubUrl: 'https://github.com/ggproject'
      }
    });
  });

  it('sanitizes stored contact payloads and marks delivered when SMTP succeeds', async () => {
    const sendMail = jest.fn().mockResolvedValue(undefined);
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });

    appConfig.smtpHost = 'smtp.example.com';
    appConfig.smtpPort = 465;
    appConfig.smtpSecure = true;
    appConfig.smtpUser = 'mailer';
    appConfig.smtpPass = 'secret';
    appConfig.smtpFrom = 'no-reply@example.com';
    appConfig.contactTo = 'owner@example.com';

    await expect(
      service.submit(
        {
          name: '  <Alice>  ',
          email: ' alice@example.com ',
          subject: '  Hello <world> ',
          message: 'Line 1\r\nLine 2<script>alert(1)</script>'
        } as any,
        ' 127.0.0.1 ',
        ' Browser<bot> '
      )
    ).resolves.toEqual({
      ok: true,
      stored: true,
      delivered: true
    });

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'no-reply@example.com',
        to: 'owner@example.com',
        replyTo: 'alice@example.com',
        subject: '[Contact] Hello world'
      })
    );
    expect(savedDocs).toEqual([
      expect.objectContaining({
        name: 'Alice',
        email: 'alice@example.com',
        subject: 'Hello world',
        message: 'Line 1\nLine 2scriptalert(1)/script',
        ip: '127.0.0.1',
        userAgent: 'Browserbot',
        delivered: true,
        deliveryError: ''
      })
    ]);
  });

  it('stores smtp failures without exposing transport errors and enforces per-ip rate limits', async () => {
    const sendMail = jest.fn().mockRejectedValue(new Error('smtp credentials leaked'));
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });

    appConfig.smtpHost = 'smtp.example.com';
    appConfig.contactTo = 'owner@example.com';
    appConfig.contactRateLimitWindowMs = 60_000;
    appConfig.contactRateLimitMax = 2;

    const payload = {
      name: 'Bob',
      email: 'bob@example.com',
      subject: 'Question',
      message: 'Hello'
    } as any;

    await expect(service.submit(payload, '10.0.0.1', 'jest')).resolves.toEqual({
      ok: true,
      stored: true,
      delivered: false
    });
    await expect(service.submit(payload, '10.0.0.1', 'jest')).resolves.toEqual({
      ok: true,
      stored: true,
      delivered: false
    });
    await expect(service.submit(payload, '10.0.0.1', 'jest')).rejects.toThrow(
      new HttpException('Too many contact requests. Please try again later.', HttpStatus.TOO_MANY_REQUESTS)
    );

    expect(savedDocs[0]).toEqual(
      expect.objectContaining({
        delivered: false,
        deliveryError: 'smtp_send_failed'
      })
    );
  });
});
