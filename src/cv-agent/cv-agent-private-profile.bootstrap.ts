import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { CvService } from '../cv/cv.service';
import { UsersService } from '../users/users.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentRepositoryImportService } from './cv-agent-repository-import.service';
import { GUILLAUME_PRIVATE_CRITERIA } from './guillaume-private-criteria';
import { GUILLAUME_PRIVATE_MEMORY } from './guillaume-private-memory';
import { GUILLAUME_PRIVATE_PROFILE, PRIVATE_PROFILE_VERSION } from './guillaume-private-profile';
import {
  GUILLAUME_HISTORICAL_REFERENCE_RULES,
  GUILLAUME_PRIVATE_WORKFLOW
} from './guillaume-private-workflow';

@Injectable()
export class CvAgentPrivateProfileBootstrap implements OnModuleInit {
  private readonly logger = new Logger(CvAgentPrivateProfileBootstrap.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly cvService: CvService,
    private readonly knowledgeService: CvAgentKnowledgeService,
    private readonly repositoryImport: CvAgentRepositoryImportService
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

    const ownerId = owner.id;
    const current = await this.cvService.getHelperProfile(ownerId);
    const currentProfile = current && typeof current === 'object' && !Array.isArray(current)
      ? (current as { profile?: unknown }).profile
      : undefined;
    const profileRecord = currentProfile && typeof currentProfile === 'object' && !Array.isArray(currentProfile)
      ? currentProfile as Record<string, unknown>
      : {};
    const identityRecord = this.record(profileRecord.identity);
    const contactRecord = this.record(profileRecord.contact);

    const mergedProfile = {
      ...GUILLAUME_PRIVATE_PROFILE,
      identity: {
        ...GUILLAUME_PRIVATE_PROFILE.identity,
        email: typeof identityRecord.email === 'string' ? identityRecord.email : undefined,
        phone: typeof identityRecord.phone === 'string' ? identityRecord.phone : undefined,
        photoUrl: typeof identityRecord.photoUrl === 'string' ? identityRecord.photoUrl : undefined,
        links: {
          ...GUILLAUME_PRIVATE_PROFILE.identity.links,
          ...this.record(identityRecord.links)
        }
      },
      contact: {
        ...GUILLAUME_PRIVATE_PROFILE.contact,
        publicEmail: typeof contactRecord.publicEmail === 'string' ? contactRecord.publicEmail : undefined
      }
    };

    await this.cvService.saveHelperProfile(ownerId, mergedProfile);
    await this.knowledgeService.upsert(ownerId, {
      version: PRIVATE_PROFILE_VERSION,
      profile: mergedProfile as unknown as Record<string, unknown>,
      criteria: GUILLAUME_PRIVATE_CRITERIA,
      memory: GUILLAUME_PRIVATE_MEMORY,
      workflow: GUILLAUME_PRIVATE_WORKFLOW,
      historicalReferences: GUILLAUME_HISTORICAL_REFERENCE_RULES
    });

    if (String(process.env.CV_AGENT_SYNC_SOURCE_ON_START || 'false').toLowerCase() === 'true') {
      try {
        const status = await this.repositoryImport.syncForUser(ownerId);
        this.logger.log(`CV repository synchronized: ${status.total} text sources.`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`CV repository synchronization failed: ${message}`);
      }
    }

    this.logger.log(`Private CV knowledge ${PRIVATE_PROFILE_VERSION} seeded for the configured owner only.`);
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  }
}
