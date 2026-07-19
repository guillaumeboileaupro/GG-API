import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { CvService } from '../cv/cv.service';
import { UsersService } from '../users/users.service';
import { GUILLAUME_PRIVATE_PROFILE, PRIVATE_PROFILE_VERSION } from './guillaume-private-profile';

@Injectable()
export class CvAgentPrivateProfileBootstrap implements OnModuleInit {
  private readonly logger = new Logger(CvAgentPrivateProfileBootstrap.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly cvService: CvService
  ) {}

  async onModuleInit(): Promise<void> {
    const ownerEmail = String(process.env.CV_AGENT_PRIVATE_OWNER_EMAIL || '').trim().toLowerCase();
    if (!ownerEmail) {
      this.logger.warn('CV_AGENT_PRIVATE_OWNER_EMAIL is not configured; private CV knowledge was not seeded.');
      return;
    }

    const owner = await this.usersService.findByEmail(ownerEmail);
    if (!owner) {
      this.logger.warn('Configured CV agent private owner does not exist yet; seed deferred.');
      return;
    }

    const current = await this.cvService.getHelperProfile(owner.id);
    const currentProfile = current && typeof current === 'object' && !Array.isArray(current)
      ? (current as { profile?: unknown }).profile
      : undefined;
    const profileRecord = currentProfile && typeof currentProfile === 'object' && !Array.isArray(currentProfile)
      ? (currentProfile as Record<string, unknown>)
      : {};

    const identityRecord = profileRecord.identity && typeof profileRecord.identity === 'object' && !Array.isArray(profileRecord.identity)
      ? (profileRecord.identity as Record<string, unknown>)
      : {};
    const contactRecord = profileRecord.contact && typeof profileRecord.contact === 'object' && !Array.isArray(profileRecord.contact)
      ? (profileRecord.contact as Record<string, unknown>)
      : {};

    await this.cvService.saveHelperProfile(owner.id, {
      ...GUILLAUME_PRIVATE_PROFILE,
      identity: {
        ...GUILLAUME_PRIVATE_PROFILE.identity,
        email: typeof identityRecord.email === 'string' ? identityRecord.email : undefined,
        phone: typeof identityRecord.phone === 'string' ? identityRecord.phone : undefined,
        photoUrl: typeof identityRecord.photoUrl === 'string' ? identityRecord.photoUrl : undefined,
        links: {
          ...GUILLAUME_PRIVATE_PROFILE.identity.links,
          ...(identityRecord.links && typeof identityRecord.links === 'object' && !Array.isArray(identityRecord.links)
            ? identityRecord.links as Record<string, string>
            : {})
        }
      },
      contact: {
        ...GUILLAUME_PRIVATE_PROFILE.contact,
        publicEmail: typeof contactRecord.publicEmail === 'string' ? contactRecord.publicEmail : undefined
      }
    });

    this.logger.log(`Private CV knowledge ${PRIVATE_PROFILE_VERSION} seeded for the configured owner only.`);
  }
}
