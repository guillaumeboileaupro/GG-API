import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException
} from '@nestjs/common';
import { createHash, createHmac, randomBytes } from 'crypto';
import { InjectModel } from '@nestjs/mongoose';
import { Express } from 'express';
import { Model, Types } from 'mongoose';
import { appConfig } from '../common/config';
import { EphemeralStateService } from '../common/ephemeral-state.service';
import { UsersService } from '../users/users.service';
import {
  createEmptyCvProfile,
  sanitizeCvHelperProfile,
  validateCvHelperProfile
} from './cv-helper-profile.validation';
import { CvProfile as CvHelperProfile, CvHelperValidationError } from './dto/cv-helper-profile.dto';
import { ImportLinkedinDto, ImportOrcidDto, ImportResearchGateDto } from './dto/import-cv.dto';
import {
  CvEducationInputDto,
  CvExperienceInputDto,
  CvPublicationInputDto,
  CvSkillInputDto,
  UpdateCvProfileDto
} from './dto/update-cv.dto';
import {
  CvDataSource,
  CvProfile,
  CvProfileDocument
} from './schemas/cv-profile.schema';
import { CvExperience, CvExperienceDocument } from './schemas/cv-experience.schema';
import { CvEducation, CvEducationDocument } from './schemas/cv-education.schema';
import { CvPublication, CvPublicationDocument } from './schemas/cv-publication.schema';
import { CvSkill, CvSkillDocument } from './schemas/cv-skill.schema';

const SOURCE_PRIORITY: Record<CvDataSource, number> = {
  orcid: 0,
  rg: 1,
  linkedin: 2,
  manual: 3
};

const PUBLIC_CV_DEFAULT_LANGUAGE = 'en';
const ORCID_CACHE_TTL_MS = 15 * 60 * 1000;
const CROSSREF_CACHE_TTL_MS = 30 * 60 * 1000;
const GITHUB_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const HAL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const THESIS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CV_HELPER_MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const CV_PROFILE_FETCH_TIMEOUT_MS = 12_000;
const CV_PROFILE_FETCH_MAX_HTML_BYTES = 2 * 1024 * 1024;
const CV_PROFILE_BROWSER_WAIT_MS = 1_200;
const CV_PROFILE_BROWSER_NAV_TIMEOUT_MS = 30_000;
const CV_PROFILE_BROWSER_FALLBACK_ENABLED = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.CV_PROFILE_BROWSER_FETCH || '').toLowerCase()
);

type ZipLib = {
  unzipSync: (buffer: Uint8Array) => Record<string, Uint8Array>;
  strFromU8: (data: Uint8Array) => string;
};

type OrcidDate = {
  year?: { value?: string };
  month?: { value?: string };
  day?: { value?: string };
};

type OrcidExternalId = {
  'external-id-type'?: string;
  'external-id-value'?: string;
  'external-id-url'?: { value?: string };
};

type OrcidWorkSummary = {
  title?: { title?: { value?: string } };
  'journal-title'?: { value?: string };
  'publication-date'?: OrcidDate;
  'external-ids'?: {
    'external-id'?: OrcidExternalId[];
  };
};

type OrcidEmploymentSummary = {
  organization?: { name?: string };
  'role-title'?: string;
  'department-name'?: string;
  'start-date'?: OrcidDate;
  'end-date'?: OrcidDate;
};

type OrcidEducationSummary = {
  organization?: { name?: string };
  'role-title'?: string;
  'start-date'?: OrcidDate;
  'end-date'?: OrcidDate;
};

type ParsedOrcid = {
  fullName?: string;
  bio?: string;
  affiliation?: string;
  experiences: CvExperienceInputDto[];
  education: CvEducationInputDto[];
  publications: CvPublicationInputDto[];
};

type ParsedOrcidProfile = {
  fullName?: string;
  biography?: string;
  affiliation?: string;
};

type PublicOrcidWork = {
  title: string;
  year?: string;
  journal?: string;
  doi?: string;
  url?: string;
  type?: string;
};

type PublicOrcidWorksResponse = {
  orcidId: string;
  fetchedAt: string;
  cache: {
    hit: boolean;
    expiresAt: string;
  };
  works: PublicOrcidWork[];
};

type PublicOrcidProfileResponse = {
  orcidId: string;
  fetchedAt: string;
  cache: {
    hit: boolean;
    expiresAt: string;
  };
  profile: ParsedOrcidProfile;
};

type CvExternalLinks = {
  linkedinUrl?: string;
  researchGateUrl?: string;
  orcidUrl?: string;
  githubUrl?: string;
  halUrl?: string;
  thesesUrl?: string;
  wikidataUrl?: string;
  universityProfileUrl?: string;
  lisaThesisUrl?: string;
  nasaAdsUrl?: string;
  inspireHepUrl?: string;
  googleScholarUrl?: string;
  arxivUrl?: string;
};

type PublicCvGithubProfile = {
  login: string;
  name?: string;
  avatarUrl?: string;
  bio?: string;
  htmlUrl: string;
  followers: number;
  following: number;
  publicRepos: number;
};

type PublicCvGithubRepository = {
  name: string;
  fullName: string;
  htmlUrl: string;
  description?: string;
  language?: string;
  stars: number;
  forks: number;
  updatedAt?: string;
};

type PublicCvGithubResponse = {
  enabled: boolean;
  username?: string;
  fetchedAt: string;
  cache: {
    hit: boolean;
    expiresAt: string;
  };
  links: CvExternalLinks;
  profile?: PublicCvGithubProfile;
  repositories: PublicCvGithubRepository[];
  languages: Array<{ language: string; count: number }>;
  totalStars: number;
};

type PublicCvHalPublication = {
  title: string;
  year?: string;
  journal?: string;
  doi?: string;
  authors: string[];
  url?: string;
  type?: string;
};

type PublicCvHalResponse = {
  enabled: boolean;
  query?: string;
  queryMode?: 'orcid' | 'author';
  fetchedAt: string;
  cache: {
    hit: boolean;
    expiresAt: string;
  };
  links: CvExternalLinks;
  publications: PublicCvHalPublication[];
};

type PublicCvThesisItem = {
  title: string;
  year?: string;
  institution?: string;
  supervisor?: string;
  abstract?: string;
  url?: string;
};

type PublicCvThesisResponse = {
  enabled: boolean;
  author?: string;
  fetchedAt: string;
  cache: {
    hit: boolean;
    expiresAt: string;
  };
  links: CvExternalLinks;
  theses: PublicCvThesisItem[];
};

type ParsedLinkedinFromUrl = {
  fullName?: string;
  headline?: string;
  affiliation?: string;
  bio?: string;
  experiences: CvExperienceInputDto[];
  education: CvEducationInputDto[];
  skills: CvSkillInputDto[];
};

type ParsedResearchGateFromUrl = {
  fullName?: string;
  headline?: string;
  affiliation?: string;
  bio?: string;
  publications: CvPublicationInputDto[];
  projects: CvPublicationInputDto[];
};

type CvLegacyLinksDto = {
  orcidId?: string;
  orcidUrl?: string;
  linkedinUrl?: string;
  researchGateUrl?: string;
  githubUrl?: string;
  email?: string;
};

type CvLegacyExperienceDto = {
  id: string;
  title: string;
  organization: string;
  company: string;
  startDate?: string;
  endDate?: string;
  description?: string;
  logoUrl?: string;
  source: CvDataSource;
  hidden: boolean;
};

type CvLegacyEducationDto = {
  id: string;
  degree: string;
  institution: string;
  year?: string;
  logoUrl?: string;
  source: CvDataSource;
  hidden: boolean;
};

type CvLegacyPublicationDto = {
  id: string;
  title: string;
  venue?: string;
  year?: string;
  doi?: string;
  url?: string;
  source: CvDataSource;
  hidden: boolean;
};

type CvLegacySkillDto = {
  id: string;
  name: string;
  level?: string;
  source: CvDataSource;
  hidden: boolean;
};

type CvLegacyDto = {
  id: string;
  ownerId: string;
  slug: string;
  isPublic: boolean;
  fullName: string;
  subtitle?: string;
  profileImageUrl?: string;
  headline?: string;
  location?: string;
  affiliation?: string;
  bio?: string;
  language: string;
  pdfUrl?: string;
  links: CvLegacyLinksDto;
  contactSummary?: string;
  sourceSettings: {
    orcid: boolean;
    linkedin: boolean;
    researchgate: boolean;
  };
  sectionsVisibility: {
    about: boolean;
    experience: boolean;
    publications: boolean;
    education: boolean;
    skills: boolean;
    contact: boolean;
  };
  experiences: CvLegacyExperienceDto[];
  education: CvLegacyEducationDto[];
  publications: CvLegacyPublicationDto[];
  skills: CvLegacySkillDto[];
  createdAt?: string;
  updatedAt?: string;
  title: string;
  summary: string;
  content: string;
};

type OrcidRecordPayload = {
  person?: {
    name?: {
      'given-names'?: { value?: string };
      'family-name'?: { value?: string };
    };
    biography?: { content?: string };
  };
  'activities-summary'?: {
    employments?: {
      'affiliation-group'?: Array<{
        summaries?: Array<{
          'employment-summary'?: OrcidEmploymentSummary;
        }>;
      }>;
    };
    educations?: {
      'affiliation-group'?: Array<{
        summaries?: Array<{
          'education-summary'?: OrcidEducationSummary;
        }>;
      }>;
    };
    works?: {
      group?: Array<{
        'work-summary'?: OrcidWorkSummary[];
      }>;
    };
  };
};

type GithubProfileApiResponse = {
  login?: string;
  name?: string;
  avatar_url?: string;
  bio?: string;
  html_url?: string;
  followers?: number;
  following?: number;
  public_repos?: number;
};

type GithubRepoApiResponse = {
  name?: string;
  full_name?: string;
  html_url?: string;
  description?: string;
  language?: string;
  stargazers_count?: number;
  forks_count?: number;
  updated_at?: string;
};

type CvJsonPrimitive = string | number | boolean | null;
type CvJsonValue = CvJsonPrimitive | { [key: string]: CvJsonValue } | CvJsonValue[];
type CvJsonRecord = { [key: string]: CvJsonValue };

type HalDoc = {
  title_s?: CvJsonValue;
  producedDateY_i?: CvJsonValue;
  journalTitle_s?: CvJsonValue;
  doiId_s?: CvJsonValue;
  authFullName_s?: CvJsonValue;
  uri_s?: CvJsonValue;
  docType_s?: CvJsonValue;
};

type HalPayload = {
  response?: {
    docs?: HalDoc[];
  };
};

type CrossrefMessage = {
  title?: CvJsonValue;
  'container-title'?: CvJsonValue;
  issued?: { 'date-parts'?: CvJsonValue[] };
  'published-print'?: { 'date-parts'?: CvJsonValue[] };
  'published-online'?: { 'date-parts'?: CvJsonValue[] };
  URL?: string;
  type?: string;
};

type CrossrefPayload = {
  message?: CrossrefMessage;
};

type ThesesPayload = {
  theses?: CvJsonRecord[];
  items?: CvJsonRecord[];
  results?: CvJsonRecord[];
  response?: {
    docs?: CvJsonRecord[];
  };
};

type JsonLdNode = CvJsonRecord;

type BrowserPageLike = {
  goto: (url: string, options: { waitUntil: 'domcontentloaded'; timeout: number }) => Promise<void>;
  waitForLoadState: (state: 'networkidle', options: { timeout: number }) => Promise<void>;
  waitForTimeout: (timeoutMs: number) => Promise<void>;
  content: () => Promise<string>;
};

type BrowserContextLike = {
  addInitScript: (script: () => void) => Promise<void>;
  newPage: () => Promise<BrowserPageLike>;
  close: () => Promise<void>;
};

type BrowserLike = {
  newContext: (options: Record<string, CvJsonValue>) => Promise<BrowserContextLike>;
  close: () => Promise<void>;
};

type ChromiumLike = {
  launch: (options: Record<string, CvJsonValue>) => Promise<BrowserLike>;
};

type PlaywrightLike = {
  chromium?: ChromiumLike;
};

type CachedEntry<T> = {
  expiresAt: number;
  data: T;
};

type LinkedinOauthFlowState = {
  ownerId: string;
  codeVerifier: string;
  issuedAt: number;
};

@Injectable()
export class CvService {
  private readonly logger = new Logger(CvService.name);
  private readonly linkedinOauthStatePrefix = 'oauth:cv:linkedin:state:';
  private readonly orcidRecordCache = new Map<string, CachedEntry<OrcidRecordPayload>>();
  private readonly orcidWorksCache = new Map<string, CachedEntry<PublicOrcidWorksResponse>>();
  private readonly orcidProfileCache = new Map<string, CachedEntry<PublicOrcidProfileResponse>>();
  private readonly githubCache = new Map<string, CachedEntry<PublicCvGithubResponse>>();
  private readonly halCache = new Map<string, CachedEntry<PublicCvHalResponse>>();
  private readonly thesisCache = new Map<string, CachedEntry<PublicCvThesisResponse>>();
  private readonly crossrefCache = new Map<string, CachedEntry<{
    title?: string;
    journal?: string;
    year?: string;
    url?: string;
    type?: string;
  }>>();

  constructor(
    @InjectModel(CvProfile.name) private readonly cvProfileModel: Model<CvProfileDocument>,
    @InjectModel(CvExperience.name) private readonly cvExperienceModel: Model<CvExperienceDocument>,
    @InjectModel(CvEducation.name) private readonly cvEducationModel: Model<CvEducationDocument>,
    @InjectModel(CvPublication.name) private readonly cvPublicationModel: Model<CvPublicationDocument>,
    @InjectModel(CvSkill.name) private readonly cvSkillModel: Model<CvSkillDocument>,
    private readonly usersService: UsersService,
    private readonly stateStore: EphemeralStateService
  ) {}

  async listLegacy(userId: string): Promise<CvLegacyDto[]> {
    const dto = await this.getMe(userId);
    return [dto];
  }

  async getMe(userId: string): Promise<CvLegacyDto> {
    const profile = await this.ensureProfile(userId);
    return this.toDto(profile, false);
  }

  async patchMe(userId: string, payload: UpdateCvProfileDto): Promise<CvLegacyDto> {
    const profile = await this.ensureProfile(userId);

    if (payload.slug !== undefined) {
      profile.slug = await this.ensureUniqueSlug(payload.slug, userId);
    }
    if (payload.isPublic !== undefined) {
      profile.isPublic = payload.isPublic;
    }

    const nextName = payload.fullName ?? payload.title;
    if (nextName !== undefined) {
      profile.fullName = this.trimOrEmpty(nextName);
      profile.fieldSources.fullName = 'manual';
    }

    if (payload.headline !== undefined) {
      profile.headline = this.trimOrEmpty(payload.headline);
      profile.fieldSources.headline = 'manual';
    }

    if (payload.affiliation !== undefined) {
      profile.affiliation = this.trimOrEmpty(payload.affiliation);
      profile.fieldSources.affiliation = 'manual';
    }

    const nextBio = payload.bio ?? payload.summary ?? payload.content;
    if (nextBio !== undefined) {
      profile.bio = this.trimOrEmpty(nextBio);
      profile.fieldSources.bio = 'manual';
    }

    if (payload.language !== undefined) {
      profile.language = this.normalizeLanguage(payload.language);
    }

    if (payload.sectionsVisibility) {
      profile.sectionsVisibility = {
        ...profile.sectionsVisibility,
        ...payload.sectionsVisibility
      };
    }

    if (payload.sourceSettings) {
      profile.sourceSettings = {
        ...profile.sourceSettings,
        ...payload.sourceSettings
      };
    }

    if (payload.links) {
      profile.links = {
        ...profile.links,
        ...this.normalizeLinks(payload.links)
      };

      if (profile.links.orcidId) {
        profile.links.orcidUrl = `https://orcid.org/${profile.links.orcidId}`;
      }
    }

    await profile.save();

    if (payload.experiences) {
      await this.replaceExperiences(userId, payload.experiences);
    }
    if (payload.education) {
      await this.replaceEducation(userId, payload.education);
    }
    if (payload.publications) {
      await this.replacePublications(userId, payload.publications);
    }
    if (payload.skills) {
      await this.replaceSkills(userId, payload.skills);
    }

    const refreshed = await this.ensureProfile(userId);
    return this.toDto(refreshed, false);
  }

  async createLinkedinAuthUrl(userId: string): Promise<string> {
    this.assertLinkedinOauthConfigured();

    const state = this.createLinkedinOauthState(userId);
    const authUrl = new URL('https://www.linkedin.com/oauth/v2/authorization');
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', appConfig.linkedinClientId);
    authUrl.searchParams.set('redirect_uri', appConfig.linkedinRedirectUri);
    authUrl.searchParams.set('scope', appConfig.linkedinScopes.join(' '));
    authUrl.searchParams.set('state', state.state);

    if (appConfig.oauthPkceRequired) {
      authUrl.searchParams.set('code_challenge', this.createPkceChallenge(state.codeVerifier));
      authUrl.searchParams.set('code_challenge_method', 'S256');
    }

    await this.stateStore.setJson(
      this.linkedinOauthStateKey(state.state),
      { ownerId: userId, codeVerifier: state.codeVerifier, issuedAt: Date.now() },
      appConfig.oauthStateTtlMs
    );
    return authUrl.toString();
  }

  async handleLinkedinCallback(code: string, state: string): Promise<{
    ownerId: string;
    imported: true;
    fullName?: string;
    email?: string;
    linkedinUrl?: string;
  }> {
    this.assertLinkedinOauthConfigured();
    const flow = await this.consumeLinkedinOauthState(state);
    const token = await this.exchangeLinkedinCodeForToken(code, flow.codeVerifier);
    const profile = await this.fetchLinkedinOauthProfile(token.accessToken);

    const payload: ImportLinkedinDto = {
      linkedinUrl: profile.linkedinUrl || undefined,
      fullName: profile.fullName || undefined,
      headline: profile.headline || undefined,
      email: profile.email || undefined
    };

    if (!payload.linkedinUrl && !payload.fullName && !payload.headline && !payload.email) {
      throw new BadRequestException('LinkedIn OAuth returned no usable profile fields');
    }

    await this.importLinkedin(flow.ownerId, payload);
    return {
      ownerId: flow.ownerId,
      imported: true,
      fullName: payload.fullName,
      email: payload.email,
      linkedinUrl: payload.linkedinUrl
    };
  }

  async importOrcid(userId: string, payload: ImportOrcidDto): Promise<CvLegacyDto> {
    const profile = await this.ensureProfile(userId);
    const orcidId = this.normalizeOrcidId(payload.orcidId || profile.links.orcidId || '');
    if (!orcidId) {
      throw new BadRequestException('ORCID iD required');
    }

    profile.links.orcidId = orcidId;
    profile.links.orcidUrl = `https://orcid.org/${orcidId}`;
    profile.sourceSettings.orcid = true;

    const parsed = await this.fetchOrcidData(orcidId);
    this.applyProfileField(profile, 'fullName', parsed.fullName, 'orcid');
    this.applyProfileField(profile, 'headline', parsed.fullName ? 'Researcher' : undefined, 'orcid');
    this.applyProfileField(profile, 'affiliation', parsed.affiliation, 'orcid');
    this.applyProfileField(profile, 'bio', parsed.bio, 'orcid');

    await profile.save();

    await this.mergeExperiences(userId, parsed.experiences, 'orcid');
    await this.mergeEducation(userId, parsed.education, 'orcid');
    await this.mergePublications(userId, parsed.publications, 'orcid');

    return this.getMe(userId);
  }

  async importLinkedin(userId: string, payload: ImportLinkedinDto): Promise<CvLegacyDto> {
    const profile = await this.ensureProfile(userId);
    let linkedinUrl = profile.links.linkedinUrl || '';
    let extracted: ParsedLinkedinFromUrl | null = null;
    let fetchError = false;

    if (payload.linkedinUrl !== undefined) {
      linkedinUrl = this.normalizeLinkedinUrl(payload.linkedinUrl);
      profile.links.linkedinUrl = linkedinUrl;
      profile.sourceSettings.linkedin = Boolean(linkedinUrl);
    }

    if (linkedinUrl) {
      try {
        extracted = await this.fetchLinkedinPublicProfile(linkedinUrl);
      } catch (error) {
        fetchError = true;
        extracted = this.inferLinkedinProfileFromUrl(linkedinUrl);
      }
      if (!this.hasMeaningfulLinkedinData(extracted)) {
        extracted = this.inferLinkedinProfileFromUrl(linkedinUrl);
      }
      if (fetchError && !this.hasMeaningfulLinkedinData(extracted)) {
        this.logger.warn(`LinkedIn URL fetch blocked/unavailable for ${linkedinUrl}; keeping URL without parsed fields.`);
      }
      this.applyProfileField(profile, 'fullName', extracted.fullName, 'linkedin', true);
      this.applyProfileField(profile, 'headline', extracted.headline, 'linkedin', true);
      this.applyProfileField(profile, 'affiliation', extracted.affiliation, 'linkedin', true);
      this.applyProfileField(profile, 'bio', extracted.bio, 'linkedin', true);
    }

    this.applyProfileField(profile, 'fullName', payload.fullName, 'linkedin', true);
    this.applyProfileField(profile, 'headline', payload.headline, 'linkedin', true);
    this.applyProfileField(profile, 'affiliation', payload.affiliation, 'linkedin', true);
    const email = this.trimOrEmpty(payload.email || '');
    if (email && this.isLikelyEmailAddress(email)) {
      profile.links.email = email;
    }
    await profile.save();

    const experiences = [...(extracted?.experiences || []), ...(payload.experiences || [])];
    const education = [...(extracted?.education || []), ...(payload.education || [])];
    const skills = [...(extracted?.skills || []), ...(payload.skills || [])];
    if (extracted && (experiences.length || education.length || skills.length)) {
      await this.purgeSourceCollections(userId, 'linkedin', {
        experiences: true,
        education: true,
        skills: true
      });
    }
    if (experiences.length) {
      await this.mergeExperiences(userId, experiences, 'linkedin');
    }
    if (education.length) {
      await this.mergeEducation(userId, education, 'linkedin');
    }
    if (skills.length) {
      await this.mergeSkills(userId, skills, 'linkedin');
    }

    return this.getMe(userId);
  }

  async importResearchGate(userId: string, payload: ImportResearchGateDto): Promise<CvLegacyDto> {
    const profile = await this.ensureProfile(userId);
    let researchGateUrl = profile.links.researchGateUrl || '';
    let extracted: ParsedResearchGateFromUrl | null = null;
    let fetchError = false;

    if (payload.researchGateUrl !== undefined) {
      researchGateUrl = this.normalizeResearchGateUrl(payload.researchGateUrl);
      profile.links.researchGateUrl = researchGateUrl;
      profile.sourceSettings.researchgate = Boolean(researchGateUrl);
    }

    if (researchGateUrl) {
      try {
        extracted = await this.fetchResearchGatePublicProfile(researchGateUrl);
      } catch (error) {
        fetchError = true;
        extracted = this.inferResearchGateProfileFromUrl(researchGateUrl);
      }
      if (!this.hasMeaningfulResearchGateData(extracted)) {
        extracted = this.inferResearchGateProfileFromUrl(researchGateUrl);
      }
      if (fetchError && !this.hasMeaningfulResearchGateData(extracted)) {
        this.logger.warn(`ResearchGate URL fetch blocked/unavailable for ${researchGateUrl}; keeping URL without parsed fields.`);
      }
      this.applyProfileField(profile, 'fullName', extracted.fullName, 'rg', true);
      this.applyProfileField(profile, 'headline', extracted.headline, 'rg', true);
      this.applyProfileField(profile, 'affiliation', extracted.affiliation, 'rg', true);
      this.applyProfileField(profile, 'bio', extracted.bio, 'rg', true);
    }
    await profile.save();

    const publications = [...(extracted?.publications || []), ...(payload.publications || [])];
    const projects = [...(extracted?.projects || []), ...(payload.projects || [])];
    if (extracted && (publications.length || projects.length)) {
      await this.purgeSourceCollections(userId, 'rg', { publications: true });
    }
    if (publications.length) {
      await this.mergePublications(userId, publications, 'rg');
    }

    if (projects.length) {
      const projectsAsPublications = projects.map((project) => ({
        ...project,
        venue: project.venue || 'Project'
      }));
      await this.mergePublications(userId, projectsAsPublications, 'rg');
    }

    return this.getMe(userId);
  }

  async refresh(userId: string): Promise<CvLegacyDto> {
    const profile = await this.ensureProfile(userId);

    if (profile.sourceSettings.orcid && profile.links.orcidId) {
      try {
        const parsed = await this.fetchOrcidData(profile.links.orcidId);
        this.applyProfileField(profile, 'fullName', parsed.fullName, 'orcid');
        this.applyProfileField(profile, 'affiliation', parsed.affiliation, 'orcid');
        this.applyProfileField(profile, 'bio', parsed.bio, 'orcid');
        await profile.save();
        await this.purgeSourceCollections(userId, 'orcid', {
          experiences: true,
          education: true,
          publications: true
        });
        await this.mergeExperiences(userId, parsed.experiences, 'orcid');
        await this.mergeEducation(userId, parsed.education, 'orcid');
        await this.mergePublications(userId, parsed.publications, 'orcid');
      } catch (error) {
        throw new InternalServerErrorException('ORCID refresh failed');
      }
    }

    if (profile.sourceSettings.linkedin && this.trimOrEmpty(profile.links.linkedinUrl || '')) {
      const linkedinUrl = this.normalizeLinkedinUrl(profile.links.linkedinUrl || '');
      try {
        const parsed = await this.fetchLinkedinPublicProfile(linkedinUrl);
        this.applyProfileField(profile, 'fullName', parsed.fullName, 'linkedin');
        this.applyProfileField(profile, 'headline', parsed.headline, 'linkedin');
        this.applyProfileField(profile, 'affiliation', parsed.affiliation, 'linkedin');
        this.applyProfileField(profile, 'bio', parsed.bio, 'linkedin');
        await profile.save();

        await this.purgeSourceCollections(userId, 'linkedin', {
          experiences: true,
          education: true,
          skills: true
        });
        await this.mergeExperiences(userId, parsed.experiences, 'linkedin');
        await this.mergeEducation(userId, parsed.education, 'linkedin');
        await this.mergeSkills(userId, parsed.skills, 'linkedin');
      } catch (_error) {
        const inferred = this.inferLinkedinProfileFromUrl(linkedinUrl);
        this.applyProfileField(profile, 'fullName', inferred.fullName, 'linkedin');
        this.applyProfileField(profile, 'headline', inferred.headline, 'linkedin');
        this.applyProfileField(profile, 'affiliation', inferred.affiliation, 'linkedin');
        this.applyProfileField(profile, 'bio', inferred.bio, 'linkedin');
        await profile.save();
      }
    }

    if (profile.sourceSettings.researchgate && this.trimOrEmpty(profile.links.researchGateUrl || '')) {
      const researchGateUrl = this.normalizeResearchGateUrl(profile.links.researchGateUrl || '');
      try {
        const parsed = await this.fetchResearchGatePublicProfile(researchGateUrl);
        this.applyProfileField(profile, 'fullName', parsed.fullName, 'rg');
        this.applyProfileField(profile, 'headline', parsed.headline, 'rg');
        this.applyProfileField(profile, 'affiliation', parsed.affiliation, 'rg');
        this.applyProfileField(profile, 'bio', parsed.bio, 'rg');
        await profile.save();

        await this.purgeSourceCollections(userId, 'rg', { publications: true });
        await this.mergePublications(userId, parsed.publications, 'rg');

        const projectsAsPublications = parsed.projects.map((project) => ({
          ...project,
          venue: project.venue || 'Project'
        }));
        await this.mergePublications(userId, projectsAsPublications, 'rg');
      } catch (_error) {
        const inferred = this.inferResearchGateProfileFromUrl(researchGateUrl);
        this.applyProfileField(profile, 'fullName', inferred.fullName, 'rg');
        this.applyProfileField(profile, 'headline', inferred.headline, 'rg');
        this.applyProfileField(profile, 'affiliation', inferred.affiliation, 'rg');
        this.applyProfileField(profile, 'bio', inferred.bio, 'rg');
        await profile.save();
      }
    }

    return this.getMe(userId);
  }

  async getHelperProfile(userId: string): Promise<{
    profile: CvHelperProfile;
    source: 'stored' | 'fallback';
    validationErrors: CvHelperValidationError[];
  }> {
    const profile = await this.ensureProfile(userId);
    const stored = this.readStoredHelperProfile(profile);

    if (stored) {
      return {
        profile: stored,
        source: 'stored',
        validationErrors: validateCvHelperProfile(stored)
      };
    }

    const dto = await this.toDto(profile, false);
    const fallback = this.mapLegacyDtoToHelperProfile(dto);
    return {
      profile: fallback,
      source: 'fallback',
      validationErrors: validateCvHelperProfile(fallback)
    };
  }

  validateHelperProfile(payload: object | undefined): {
    ok: boolean;
    errors: CvHelperValidationError[];
    profile: CvHelperProfile;
  } {
    const profile = sanitizeCvHelperProfile(payload);
    const errors = validateCvHelperProfile(profile);
    return {
      ok: errors.length === 0,
      errors,
      profile
    };
  }

  async saveHelperProfile(userId: string, payload: object | undefined): Promise<{
    ok: true;
    profile: CvHelperProfile;
    legacyCv: CvLegacyDto;
  }> {
    const validated = this.validateHelperProfile(payload);
    if (!validated.ok) {
      throw new BadRequestException({
        message: 'Invalid CvProfile payload',
        errors: validated.errors
      });
    }

    const profile = await this.ensureProfile(userId);
    profile.helperProfile = validated.profile as Record<string, CvJsonValue>;
    this.syncProfileFromHelper(profile, validated.profile);
    await profile.save();

    await this.syncCollectionsFromHelper(userId, validated.profile);
    const legacyCv = await this.getMe(userId);
    return {
      ok: true,
      profile: validated.profile,
      legacyCv
    };
  }

  parseLinkedinZip(file: Express.Multer.File | undefined): {
    profilePatch: {
      experiences: CvExperienceInputDto[];
      education: CvEducationInputDto[];
      skills: CvSkillInputDto[];
      linkedinUrl?: string;
    };
    warnings: string[];
    files: string[];
  } {
    if (!file?.buffer?.length) {
      throw new BadRequestException('LinkedIn ZIP file is required');
    }
    if (file.size > CV_HELPER_MAX_UPLOAD_BYTES) {
      throw new BadRequestException(`LinkedIn ZIP exceeds ${(CV_HELPER_MAX_UPLOAD_BYTES / 1024 / 1024).toFixed(0)} MB limit`);
    }

    const zipLib = this.getZipLib();
    const archive = zipLib.unzipSync(new Uint8Array(file.buffer));
    const entryNames = Object.keys(archive);
    if (!entryNames.length) {
      throw new BadRequestException('LinkedIn ZIP is empty');
    }

    const warnings: string[] = [];
    const files = [...entryNames].sort();
    const csvEntries = files.filter((name) => name.toLowerCase().endsWith('.csv'));

    const findCsv = (...keywords: string[]): string | undefined => {
      return csvEntries.find((name) => {
        const normalized = this.key(name.replace(/\\/g, '/').split('/').pop() || name);
        return keywords.some((keyword) => normalized.includes(this.key(keyword)));
      });
    };

    const positionsFile = findCsv('positions', 'experience');
    const educationFile = findCsv('education');
    const skillsFile = findCsv('skills', 'skill');
    const profileFile = files.find((name) => this.key(name).includes('profile'));

    if (!positionsFile) {
      warnings.push('Positions CSV not found (expected file like Positions.csv).');
    }
    if (!educationFile) {
      warnings.push('Education CSV not found (expected file like Education.csv).');
    }

    const profilePatch = {
      experiences: positionsFile
        ? this.parseLinkedinPositionsCsv(zipLib.strFromU8(archive[positionsFile]))
        : [],
      education: educationFile
        ? this.parseLinkedinEducationCsv(zipLib.strFromU8(archive[educationFile]))
        : [],
      skills: skillsFile
        ? this.parseLinkedinSkillsCsv(zipLib.strFromU8(archive[skillsFile]))
        : [],
      linkedinUrl: profileFile
        ? this.extractLinkedinUrl(zipLib.strFromU8(archive[profileFile]))
        : undefined
    };

    return {
      profilePatch,
      warnings,
      files
    };
  }

  async getPublicHelperProfile(): Promise<{
    configured: boolean;
    profile: CvHelperProfile | null;
  }> {
    const publicProfile = await this.cvProfileModel
      .findOne({ isPublic: true })
      .sort({ updatedAt: -1, createdAt: -1 })
      .exec();

    if (!publicProfile) {
      return { configured: false, profile: null };
    }

    const owner = await this.usersService.findById(publicProfile.userId.toString());
    const fallbackPhotoUrl = this.trimOrEmpty(owner.avatarUrl || '') || undefined;

    const stored = this.readStoredHelperProfile(publicProfile);
    if (stored) {
      return {
        configured: true,
        profile: this.sanitizeHelperProfileForPublic(stored, fallbackPhotoUrl)
      };
    }

    const dto = await this.toDto(publicProfile, true);
    return {
      configured: true,
      profile: this.sanitizeHelperProfileForPublic(this.mapLegacyDtoToHelperProfile(dto), fallbackPhotoUrl)
    };
  }

  async getPublicBySlug(slug: string): Promise<CvLegacyDto> {
    const normalized = this.normalizeSlug(slug);
    const profile = await this.cvProfileModel.findOne({ slug: normalized, isPublic: true }).exec();
    if (!profile) {
      throw new NotFoundException('CV not found');
    }
    return this.toDto(profile, true);
  }

  async getLatestPublic(): Promise<CvLegacyDto> {
    const profile = await this.cvProfileModel
      .findOne({ isPublic: true })
      .sort({ updatedAt: -1, createdAt: -1 })
      .exec();
    if (!profile) {
      throw new NotFoundException('CV not found');
    }
    return this.toDto(profile, true);
  }

  async getPublicOrcidWorks(orcidQuery?: string): Promise<PublicOrcidWorksResponse> {
    const orcidId = this.resolvePublicOrcidId(orcidQuery);
    const cached = this.getCached(this.orcidWorksCache, orcidId);
    if (cached) {
      return {
        ...cached.data,
        cache: {
          hit: true,
          expiresAt: new Date(cached.expiresAt).toISOString()
        }
      };
    }

    const record = await this.fetchOrcidRecord(orcidId);
    const works = await this.parseAndEnrichOrcidWorks(record);
    const expiresAt = Date.now() + ORCID_CACHE_TTL_MS;
    const response: PublicOrcidWorksResponse = {
      orcidId,
      fetchedAt: new Date().toISOString(),
      cache: {
        hit: false,
        expiresAt: new Date(expiresAt).toISOString()
      },
      works
    };

    this.orcidWorksCache.set(orcidId, { expiresAt, data: response });
    return response;
  }

  async getPublicOrcidProfile(orcidQuery?: string): Promise<PublicOrcidProfileResponse> {
    const orcidId = this.resolvePublicOrcidId(orcidQuery);
    const cached = this.getCached(this.orcidProfileCache, orcidId);
    if (cached) {
      return {
        ...cached.data,
        cache: {
          hit: true,
          expiresAt: new Date(cached.expiresAt).toISOString()
        }
      };
    }

    const record = await this.fetchOrcidRecord(orcidId);
    const profile = this.parseOrcidProfile(record);
    const expiresAt = Date.now() + ORCID_CACHE_TTL_MS;
    const response: PublicOrcidProfileResponse = {
      orcidId,
      fetchedAt: new Date().toISOString(),
      cache: {
        hit: false,
        expiresAt: new Date(expiresAt).toISOString()
      },
      profile
    };

    this.orcidProfileCache.set(orcidId, { expiresAt, data: response });
    return response;
  }

  async getPublicGithub(): Promise<PublicCvGithubResponse> {
    const username = this.trimOrEmpty(appConfig.cvGithubUsername || '');
    const links = this.resolveExternalLinks();
    const nowIso = new Date().toISOString();

    if (!username) {
      return {
        enabled: false,
        fetchedAt: nowIso,
        cache: { hit: false, expiresAt: nowIso },
        links,
        repositories: [],
        languages: [],
        totalStars: 0
      };
    }

    const cacheKey = username.toLowerCase();
    const cached = this.getCached(this.githubCache, cacheKey);
    if (cached) {
      return {
        ...cached.data,
        cache: {
          hit: true,
          expiresAt: new Date(cached.expiresAt).toISOString()
        }
      };
    }

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'GG-Project-CV'
    };
    const githubTokenRaw = this.trimOrEmpty(appConfig.githubApiToken || '');
    const githubToken = this.isConfiguredOptionalValue(githubTokenRaw) ? githubTokenRaw : '';
    if (githubToken) {
      headers.Authorization = `Bearer ${githubToken}`;
    }

    try {
      const [profileResp, reposResp] = await Promise.all([
        fetch(`https://api.github.com/users/${encodeURIComponent(username)}`, { headers }),
        fetch(`https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=100&sort=updated`, { headers })
      ]);

      if (!profileResp.ok || !reposResp.ok) {
        const disabledResponse: PublicCvGithubResponse = {
          enabled: true,
          username,
          fetchedAt: nowIso,
          cache: { hit: false, expiresAt: nowIso },
          links,
          repositories: [],
          languages: [],
          totalStars: 0
        };
        return disabledResponse;
      }

      const profilePayload = (await profileResp.json()) as GithubProfileApiResponse;
      const reposPayload = (await reposResp.json()) as GithubRepoApiResponse[];
      const repositories = (Array.isArray(reposPayload) ? reposPayload : [])
        .map((repo) => ({
          name: this.trimOrEmpty(repo?.name || ''),
          fullName: this.trimOrEmpty(repo?.full_name || ''),
          htmlUrl: this.trimOrEmpty(repo?.html_url || ''),
          description: this.trimOrEmpty(repo?.description || '') || undefined,
          language: this.trimOrEmpty(repo?.language || '') || undefined,
          stars: Number(repo?.stargazers_count ?? 0),
          forks: Number(repo?.forks_count ?? 0),
          updatedAt: this.trimOrEmpty(repo?.updated_at || '') || undefined
        }))
        .filter((repo) => repo.name && repo.htmlUrl)
        .sort((a, b) => {
          if (b.stars !== a.stars) return b.stars - a.stars;
          return (b.updatedAt || '').localeCompare(a.updatedAt || '');
        })
        .slice(0, 12);

      const languageBuckets = new Map<string, number>();
      let totalStars = 0;
      for (const repo of repositories) {
        totalStars += repo.stars;
        if (repo.language) {
          languageBuckets.set(repo.language, (languageBuckets.get(repo.language) || 0) + 1);
        }
      }
      const languages = [...languageBuckets.entries()]
        .map(([language, count]) => ({ language, count }))
        .sort((a, b) => b.count - a.count);

      const response: PublicCvGithubResponse = {
        enabled: true,
        username,
        fetchedAt: nowIso,
        cache: { hit: false, expiresAt: new Date(Date.now() + GITHUB_CACHE_TTL_MS).toISOString() },
        links: {
          ...links,
          githubUrl: this.trimOrEmpty(profilePayload?.html_url || '') || links.githubUrl
        },
        profile: {
          login: this.trimOrEmpty(profilePayload?.login || username),
          name: this.trimOrEmpty(profilePayload?.name || '') || undefined,
          avatarUrl: this.trimOrEmpty(profilePayload?.avatar_url || '') || undefined,
          bio: this.trimOrEmpty(profilePayload?.bio || '') || undefined,
          htmlUrl: this.trimOrEmpty(profilePayload?.html_url || `https://github.com/${username}`),
          followers: Number(profilePayload?.followers ?? 0),
          following: Number(profilePayload?.following ?? 0),
          publicRepos: Number(profilePayload?.public_repos ?? repositories.length)
        },
        repositories,
        languages,
        totalStars
      };

      this.githubCache.set(cacheKey, {
        expiresAt: Date.now() + GITHUB_CACHE_TTL_MS,
        data: response
      });
      return response;
    } catch (_error) {
      return {
        enabled: true,
        username,
        fetchedAt: nowIso,
        cache: { hit: false, expiresAt: nowIso },
        links,
        repositories: [],
        languages: [],
        totalStars: 0
      };
    }
  }

  async getPublicHal(): Promise<PublicCvHalResponse> {
    const links = this.resolveExternalLinks();
    const nowIso = new Date().toISOString();

    const orcidId = this.safeNormalizeOrcidId(appConfig.cvOrcidId || '');
    const authorName = await this.resolveCvAuthorNameForPublic();
    if (!orcidId && !authorName) {
      return {
        enabled: false,
        fetchedAt: nowIso,
        cache: { hit: false, expiresAt: nowIso },
        links,
        publications: []
      };
    }

    const queryMode: 'orcid' | 'author' = orcidId ? 'orcid' : 'author';
    const query = orcidId || authorName;
    const cacheKey = `${queryMode}:${this.key(query)}`;
    const cached = this.getCached(this.halCache, cacheKey);
    if (cached) {
      return {
        ...cached.data,
        cache: {
          hit: true,
          expiresAt: new Date(cached.expiresAt).toISOString()
        }
      };
    }

    const baseUrl = (appConfig.halApiBaseUrl || 'https://api.archives-ouvertes.fr').replace(/\/+$/, '');
    const escapedQuery = query.replace(/"/g, '\\"');
    const q =
      queryMode === 'orcid'
        ? `orcidId_s:"${escapedQuery}" OR authId_i:"${escapedQuery}" OR authIdHal_s:"${escapedQuery}"`
        : `authFullName_t:"${escapedQuery}" OR authFullName_s:"${escapedQuery}"`;
    const url =
      `${baseUrl}/search/?q=${encodeURIComponent(q)}` +
      `&wt=json&rows=120&sort=producedDateY_i desc&fl=` +
      encodeURIComponent('title_s,producedDateY_i,journalTitle_s,doiId_s,authFullName_s,uri_s,docType_s');

    try {
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!response.ok) {
        return {
          enabled: true,
          query,
          queryMode,
          fetchedAt: nowIso,
          cache: { hit: false, expiresAt: nowIso },
          links,
          publications: []
        };
      }

      const payload = (await response.json()) as HalPayload;
      const docs = Array.isArray(payload?.response?.docs) ? payload.response.docs : [];
      const publications: PublicCvHalPublication[] = docs
        .map((doc) => {
          const title = this.firstString(doc?.title_s) || '';
          if (!title) return null;
          const year = this.firstString(doc?.producedDateY_i) || '';
          const journal = this.firstString(doc?.journalTitle_s) || '';
          const doiRaw = this.firstString(doc?.doiId_s) || '';
          const doi = this.normalizeDoi(doiRaw);
          const authors = this.stringList(doc?.authFullName_s);
          const urlValue = this.firstString(doc?.uri_s) || (doi ? `https://doi.org/${doi}` : '');
          const type = this.firstString(doc?.docType_s) || '';

          return {
            title,
            year: year || undefined,
            journal: journal || undefined,
            doi: doi || undefined,
            authors,
            url: urlValue || undefined,
            type: type || undefined
          } as PublicCvHalPublication;
        })
        .filter((item: PublicCvHalPublication | null): item is PublicCvHalPublication => Boolean(item))
        .sort((a: PublicCvHalPublication, b: PublicCvHalPublication) => (b.year || '').localeCompare(a.year || ''));

      const result: PublicCvHalResponse = {
        enabled: true,
        query,
        queryMode,
        fetchedAt: nowIso,
        cache: { hit: false, expiresAt: new Date(Date.now() + HAL_CACHE_TTL_MS).toISOString() },
        links,
        publications
      };

      this.halCache.set(cacheKey, {
        expiresAt: Date.now() + HAL_CACHE_TTL_MS,
        data: result
      });
      return result;
    } catch (_error) {
      return {
        enabled: true,
        query,
        queryMode,
        fetchedAt: nowIso,
        cache: { hit: false, expiresAt: nowIso },
        links,
        publications: []
      };
    }
  }

  async getPublicThesis(): Promise<PublicCvThesisResponse> {
    const links = this.resolveExternalLinks();
    const nowIso = new Date().toISOString();
    const authorName = await this.resolveCvAuthorNameForPublic();

    if (!authorName) {
      return {
        enabled: false,
        fetchedAt: nowIso,
        cache: { hit: false, expiresAt: nowIso },
        links,
        theses: []
      };
    }

    const cacheKey = this.key(authorName);
    const cached = this.getCached(this.thesisCache, cacheKey);
    if (cached) {
      return {
        ...cached.data,
        cache: {
          hit: true,
          expiresAt: new Date(cached.expiresAt).toISOString()
        }
      };
    }

    const baseUrl = (appConfig.thesesApiBaseUrl || 'https://theses.fr/api/v1').replace(/\/+$/, '');
    const candidates = [
      `${baseUrl}/theses/recherche/?q=${encodeURIComponent(authorName)}&nombre=60`,
      `${baseUrl}/personnes/recherche/?q=${encodeURIComponent(authorName)}&nombre=60`
    ];

    const theses: PublicCvThesisItem[] = [];
    for (const url of candidates) {
      try {
        const response = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!response.ok) continue;
        const payload = (await response.json()) as ThesesPayload;
        const extracted = this.extractTheses(payload);
        if (extracted.length) {
          theses.push(...extracted);
          break;
        }
      } catch (_error) {
        continue;
      }
    }

    const unique = new Map<string, PublicCvThesisItem>();
    for (const item of theses) {
      const key = this.key(`${item.title}|${item.year || ''}|${item.institution || ''}`);
      if (!unique.has(key)) {
        unique.set(key, item);
      }
    }

    const result: PublicCvThesisResponse = {
      enabled: true,
      author: authorName,
      fetchedAt: nowIso,
      cache: { hit: false, expiresAt: new Date(Date.now() + THESIS_CACHE_TTL_MS).toISOString() },
      links,
      theses: [...unique.values()].sort((a, b) => (b.year || '').localeCompare(a.year || ''))
    };

    this.thesisCache.set(cacheKey, {
      expiresAt: Date.now() + THESIS_CACHE_TTL_MS,
      data: result
    });
    return result;
  }

  private async ensureProfile(userId: string): Promise<CvProfileDocument> {
    const userObjectId = new Types.ObjectId(userId);
    const existing = await this.cvProfileModel.findOne({ userId: userObjectId }).exec();
    if (existing) {
      if (!existing.slug) {
        const user = await this.usersService.findById(userId);
        existing.slug = await this.ensureUniqueSlug(user.username || user.displayName || `user-${userId.slice(-8)}`, userId);
        await existing.save();
      }
      return existing;
    }

    const user = await this.usersService.findById(userId);
    const slugBase = user.username || user.displayName || `user-${userId.slice(-8)}`;
    const slug = await this.ensureUniqueSlug(slugBase, userId);

    const created = await this.cvProfileModel.create({
      userId: userObjectId,
      slug,
      isPublic: false,
      fullName: user.displayName || '',
      headline: '',
      affiliation: '',
      bio: user.bio || '',
      language: PUBLIC_CV_DEFAULT_LANGUAGE,
      sectionsVisibility: {
        about: true,
        experience: true,
        publications: true,
        education: true,
        skills: true,
        contact: false
      },
      sourceSettings: {
        orcid: true,
        linkedin: false,
        researchgate: false
      },
      links: {
        email: ''
      },
      fieldSources: {
        fullName: 'manual',
        headline: 'manual',
        affiliation: 'manual',
        bio: 'manual'
      }
    });

    return created;
  }

  private async ensureUniqueSlug(raw: string, userId: string): Promise<string> {
    const base = this.normalizeSlug(raw);
    const safeBase = base || `user-${userId.slice(-8)}`;
    let candidate = safeBase;
    let suffix = 2;

    while (true) {
      const existing = await this.cvProfileModel
        .findOne({ slug: candidate, userId: { $ne: new Types.ObjectId(userId) } })
        .exec();
      if (!existing) return candidate;
      candidate = `${safeBase}-${suffix}`;
      suffix += 1;
    }
  }

  private normalizeSlug(raw: string): string {
    return raw
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 80);
  }

  private normalizeLanguage(raw: string): string {
    const lower = raw.trim().toLowerCase();
    return lower === 'fr' ? 'fr' : 'en';
  }

  private normalizeOrcidId(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const normalized = trimmed
      .replace(/^https?:\/\/orcid\.org\//i, '')
      .trim()
      .toUpperCase();

    if (!/^\d{4}-\d{4}-\d{4}-[\dX]{4}$/.test(normalized)) {
      throw new BadRequestException('Invalid ORCID iD format');
    }

    return normalized;
  }

  private safeNormalizeOrcidId(raw?: string): string {
    try {
      return this.normalizeOrcidId(raw || '');
    } catch (_error) {
      return '';
    }
  }

  private normalizeLinks(links: UpdateCvProfileDto['links']) {
    if (!links) return {};
    const out = { ...links };
    if (out.orcidId !== undefined) {
      out.orcidId = this.normalizeOrcidId(out.orcidId);
    }
    if (out.linkedinUrl !== undefined) {
      out.linkedinUrl = this.trimOrEmpty(out.linkedinUrl);
    }
    if (out.researchGateUrl !== undefined) {
      out.researchGateUrl = this.trimOrEmpty(out.researchGateUrl);
    }
    if (out.githubUrl !== undefined) {
      out.githubUrl = this.trimOrEmpty(out.githubUrl);
    }
    if (out.email !== undefined) {
      out.email = this.trimOrEmpty(out.email);
    }
    return out;
  }

  private resolvePublicOrcidId(orcidQuery?: string): string {
    const raw = this.trimOrEmpty(orcidQuery || appConfig.cvOrcidId || '');
    const normalized = this.normalizeOrcidId(raw);
    if (!normalized) {
      throw new BadRequestException('ORCID iD required');
    }
    return normalized;
  }

  private async fetchOrcidData(orcidId: string): Promise<ParsedOrcid> {
    const record = await this.fetchOrcidRecord(orcidId);
    const experiences = this.parseOrcidExperiences(record);
    const education = this.parseOrcidEducation(record);
    const publications = this.parseOrcidPublications(record);
    const profile = this.parseOrcidProfile(record, experiences, education);

    return {
      fullName: profile.fullName,
      bio: profile.biography,
      affiliation: profile.affiliation,
      experiences,
      education,
      publications
    };
  }

  private async fetchOrcidRecord(orcidId: string): Promise<OrcidRecordPayload> {
    const cached = this.getCached(this.orcidRecordCache, orcidId);
    if (cached) {
      return cached.data;
    }

    const response = await fetch(`https://pub.orcid.org/v3.0/${orcidId}/record`, {
      headers: {
        Accept: 'application/json'
      }
    });

    if (response.status === 404) {
      throw new NotFoundException('ORCID profile not found');
    }
    if (!response.ok) {
      throw new BadRequestException('Unable to fetch ORCID data');
    }

    const payload = (await response.json()) as OrcidRecordPayload;
    this.orcidRecordCache.set(orcidId, {
      expiresAt: Date.now() + ORCID_CACHE_TTL_MS,
      data: payload
    });
    return payload;
  }

  private parseOrcidProfile(
    payload: OrcidRecordPayload,
    experiences?: CvExperienceInputDto[],
    education?: CvEducationInputDto[]
  ): ParsedOrcidProfile {
    const givenName = payload?.person?.name?.['given-names']?.value?.trim() || '';
    const familyName = payload?.person?.name?.['family-name']?.value?.trim() || '';
    const fullName = [givenName, familyName].filter(Boolean).join(' ').trim();
    const biography = this.trimOrEmpty(payload?.person?.biography?.content || '');

    const experienceList = experiences || this.parseOrcidExperiences(payload);
    const educationList = education || this.parseOrcidEducation(payload);
    const affiliation =
      experienceList.find((item) => item.organization)?.organization ||
      educationList.find((item) => item.institution)?.institution ||
      '';

    return {
      fullName: fullName || undefined,
      biography: biography || undefined,
      affiliation: affiliation || undefined
    };
  }

  private parseOrcidExperiences(payload: OrcidRecordPayload): CvExperienceInputDto[] {
    const employmentGroups = payload?.['activities-summary']?.employments?.['affiliation-group'] || [];
    const experiences: CvExperienceInputDto[] = [];

    for (const group of employmentGroups as Array<{ summaries?: Array<{ 'employment-summary'?: OrcidEmploymentSummary }> }>) {
      for (const summary of group?.summaries || []) {
        const work = summary?.['employment-summary'];
        if (!work) continue;
        experiences.push({
          title:
            this.trimOrEmpty(work['role-title'] || work['department-name'] || 'Research Position') ||
            'Research Position',
          organization: this.trimOrEmpty(work.organization?.name || ''),
          startDate: this.parseOrcidDate(work['start-date']),
          endDate: this.parseOrcidDate(work['end-date']),
          description: '',
          source: 'orcid'
        });
      }
    }

    return experiences;
  }

  private parseOrcidEducation(payload: OrcidRecordPayload): CvEducationInputDto[] {
    const educationGroups = payload?.['activities-summary']?.educations?.['affiliation-group'] || [];
    const education: CvEducationInputDto[] = [];

    for (const group of educationGroups as Array<{ summaries?: Array<{ 'education-summary'?: OrcidEducationSummary }> }>) {
      for (const summary of group?.summaries || []) {
        const ed = summary?.['education-summary'];
        if (!ed) continue;
        education.push({
          degree: this.trimOrEmpty(ed['role-title'] || 'Degree') || 'Degree',
          institution: this.trimOrEmpty(ed.organization?.name || ''),
          year: this.parseOrcidDate(ed['end-date']) || this.parseOrcidDate(ed['start-date'])
        });
      }
    }

    return education;
  }

  private parseOrcidPublications(payload: OrcidRecordPayload): CvPublicationInputDto[] {
    const worksGroups = payload?.['activities-summary']?.works?.group || [];
    const publications: CvPublicationInputDto[] = [];

    for (const group of worksGroups as Array<{ 'work-summary'?: OrcidWorkSummary[] }>) {
      const work = group?.['work-summary']?.[0];
      if (!work) continue;
      const title = this.trimOrEmpty(work.title?.title?.value || '');
      if (!title) continue;

      const externalIds = work['external-ids']?.['external-id'] || [];
      const doiEntry = (externalIds as OrcidExternalId[]).find(
        (entry) => entry?.['external-id-type']?.toLowerCase() === 'doi'
      );
      const doi = this.normalizeDoi(doiEntry?.['external-id-value'] || '');
      const publicationUrl = this.trimOrEmpty(doiEntry?.['external-id-url']?.value || '');

      publications.push({
        title,
        venue: this.trimOrEmpty(work['journal-title']?.value || ''),
        year: this.parseOrcidDate(work['publication-date']),
        doi,
        url: publicationUrl || (doi ? `https://doi.org/${doi}` : ''),
        source: 'orcid'
      });
    }

    return publications;
  }

  private async parseAndEnrichOrcidWorks(payload: OrcidRecordPayload): Promise<PublicOrcidWork[]> {
    const baseWorks = this.parseOrcidPublications(payload);
    const enriched = await Promise.all(
      baseWorks.map(async (item) => {
        const crossref = item.doi ? await this.fetchCrossrefByDoi(item.doi) : undefined;
        const title = this.trimOrEmpty(crossref?.title || item.title);
        const journal = this.trimOrEmpty(crossref?.journal || item.venue || '');
        const year = this.trimOrEmpty(crossref?.year || item.year || '');
        const url = this.trimOrEmpty(crossref?.url || item.url || (item.doi ? `https://doi.org/${item.doi}` : ''));

        return {
          title: title || item.title,
          year: year || undefined,
          journal: journal || undefined,
          doi: item.doi || undefined,
          url: url || undefined,
          type: this.trimOrEmpty(crossref?.type || 'journal-article') || undefined
        } as PublicOrcidWork;
      })
    );

    const dedup = new Map<string, PublicOrcidWork>();
    for (const item of enriched) {
      const key = item.doi ? `doi:${item.doi}` : `${this.key(item.title)}|${this.key(item.year || '')}`;
      if (!dedup.has(key)) {
        dedup.set(key, item);
      }
    }

    return [...dedup.values()].sort((a, b) => (b.year || '').localeCompare(a.year || ''));
  }

  private async fetchCrossrefByDoi(doi: string): Promise<{
    title?: string;
    journal?: string;
    year?: string;
    url?: string;
    type?: string;
  } | null> {
    const normalizedDoi = this.normalizeDoi(doi);
    if (!normalizedDoi) return null;

    const cached = this.getCached(this.crossrefCache, normalizedDoi);
    if (cached) {
      return cached.data;
    }

    try {
      const response = await fetch(`https://api.crossref.org/works/${encodeURIComponent(normalizedDoi)}`, {
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) {
        return null;
      }

      const payload = (await response.json()) as CrossrefPayload;
      const message = payload?.message;
      const metadata = {
        title: this.trimOrEmpty(this.firstString(message?.title)),
        journal: this.trimOrEmpty(this.firstString(message?.['container-title'])),
        year: this.parseCrossrefYear(message),
        url: this.trimOrEmpty(message?.URL || ''),
        type: this.trimOrEmpty(message?.type || '')
      };

      this.crossrefCache.set(normalizedDoi, {
        expiresAt: Date.now() + CROSSREF_CACHE_TTL_MS,
        data: metadata
      });
      return metadata;
    } catch (_error) {
      return null;
    }
  }

  private parseCrossrefYear(message: CrossrefMessage | undefined): string | undefined {
    const dateParts =
      message?.issued?.['date-parts']?.[0] ||
      message?.['published-print']?.['date-parts']?.[0] ||
      message?.['published-online']?.['date-parts']?.[0];
    if (!Array.isArray(dateParts) || !dateParts.length) {
      return undefined;
    }
    return String(dateParts[0]);
  }

  private readStoredHelperProfile(profile: CvProfileDocument): CvHelperProfile | null {
    const raw = profile.helperProfile;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    return sanitizeCvHelperProfile(raw);
  }

  private sanitizeHelperProfileForPublic(input: CvHelperProfile, fallbackPhotoUrl?: string): CvHelperProfile {
    const profile = sanitizeCvHelperProfile(input);
    const publicEmail = profile.contact.publicEmail || profile.identity.email;
    const profilePhoto =
      this.trimOrEmpty(profile.identity.photoUrl || '') ||
      this.trimOrEmpty(fallbackPhotoUrl || '') ||
      undefined;
    return {
      ...profile,
      identity: {
        ...profile.identity,
        photoUrl: profilePhoto,
        email: undefined
      },
      contact: {
        ...profile.contact,
        publicEmail: publicEmail || undefined
      }
    };
  }

  private mapLegacyDtoToHelperProfile(dto: CvLegacyDto): CvHelperProfile {
    const links = (dto?.links || {}) as Record<string, string | undefined>;
    const fullName = this.trimOrEmpty(dto?.fullName || dto?.title || '');
    const orcid = this.trimOrEmpty(links.orcidUrl || links.orcidId || '');
    const halUrl = this.resolveHalLink(orcid, fullName);
    const thesesUrl = this.trimOrEmpty(links.theses || '');

    const education = Array.isArray(dto?.education)
      ? dto.education.map((item) => ({
          school: this.trimOrEmpty(item?.institution || ''),
          degree: this.trimOrEmpty(item?.degree || ''),
          field: '',
          startDate: this.extractYearOnly(item?.year) || '',
          endDate: this.extractYearOnly(item?.year) || null,
          location: '',
          description: undefined,
          logoKey: this.inferLogoKey(item?.institution || '')
        }))
      : [];

    const experience = Array.isArray(dto?.experiences)
      ? dto.experiences.map((item) => {
          const split = this.splitDescriptionAndBullets(this.trimOrEmpty(item?.description || ''));
          return {
            company: this.trimOrEmpty(item?.organization || item?.company || ''),
            role: this.trimOrEmpty(item?.title || ''),
            startDate: this.normalizeDateValue(item?.startDate) || '',
            endDate: this.normalizeDateValue(item?.endDate) || null,
            location: '',
            bullets: split.bullets,
            description: split.description || undefined,
            logoKey: this.inferLogoKey(item?.organization || item?.company || '')
          };
        })
      : [];

    const skillsRaw = Array.isArray(dto?.skills) ? dto.skills.map((item) => this.trimOrEmpty(item?.name || '')) : [];
    const skills = {
      languages: this.pickSkills(skillsRaw, ['english', 'french', 'spanish', 'german', 'italian', 'mandarin']),
      programming: this.pickSkills(skillsRaw, ['typescript', 'javascript', 'python', 'java', 'go', 'rust', 'sql']),
      tools: skillsRaw.filter(Boolean)
    };

    const publications = Array.isArray(dto?.publications)
      ? dto.publications.map((item) => ({
          title: this.trimOrEmpty(item?.title || ''),
          authors: [],
          venue: this.trimOrEmpty(item?.venue || ''),
          year: this.extractYearOnly(item?.year) || undefined,
          url: this.trimOrEmpty(item?.url || '') || undefined,
          doi: this.trimOrEmpty(item?.doi || '') || undefined
        }))
      : [];

    return sanitizeCvHelperProfile({
      identity: {
        fullName,
        title: this.trimOrEmpty(dto?.headline || ''),
        location: this.trimOrEmpty(dto?.location || ''),
        summary: this.trimOrEmpty(dto?.bio || dto?.summary || ''),
        photoUrl: this.trimOrEmpty(dto?.profileImageUrl || '') || undefined,
        email: this.trimOrEmpty(links.email || '') || undefined,
        phone: undefined,
        links: {
          github: this.trimOrEmpty(links.githubUrl || ''),
          linkedin: this.trimOrEmpty(links.linkedinUrl || ''),
          researchgate: this.trimOrEmpty(links.researchGateUrl || ''),
          orcid: orcid || undefined,
          hal: halUrl || undefined,
          theses: thesesUrl || undefined
        }
      },
      education: education.filter((item) => item.school || item.degree),
      experience: experience.filter((item) => item.company || item.role),
      skills,
      projects: [],
      publications: publications.filter((item) => item.title),
      theses: [],
      interests: [],
      contact: {
        publicEmail: this.trimOrEmpty(links.email || '') || undefined,
        contactFormEnabled: true
      }
    });
  }

  private syncProfileFromHelper(profile: CvProfileDocument, helper: CvHelperProfile): void {
    profile.fullName = this.trimOrEmpty(helper.identity.fullName);
    profile.headline = this.trimOrEmpty(helper.identity.title);
    profile.bio = this.trimOrEmpty(helper.identity.summary);
    profile.affiliation = this.trimOrEmpty(
      helper.experience?.[0]?.company || helper.education?.[0]?.school || profile.affiliation || ''
    );

    const links = helper.identity.links || {};
    const orcidId = this.extractOrcidId(links.orcid);

    profile.links = {
      ...profile.links,
      email: this.trimOrEmpty(helper.contact.publicEmail || helper.identity.email || ''),
      githubUrl: this.trimOrEmpty(links.github || ''),
      linkedinUrl: this.trimOrEmpty(links.linkedin || ''),
      researchGateUrl: this.trimOrEmpty(links.researchgate || ''),
      orcidId: orcidId || '',
      orcidUrl: orcidId ? `https://orcid.org/${orcidId}` : this.trimOrEmpty(links.orcid || '')
    };

    profile.sourceSettings = {
      ...profile.sourceSettings,
      linkedin: Boolean(profile.links.linkedinUrl),
      researchgate: Boolean(profile.links.researchGateUrl),
      orcid: Boolean(profile.links.orcidId)
    };

    profile.sectionsVisibility = {
      ...profile.sectionsVisibility,
      about: true,
      experience: true,
      publications: true,
      education: true,
      skills: true,
      contact: Boolean(profile.links.email)
    };
  }

  private async syncCollectionsFromHelper(userId: string, helper: CvHelperProfile): Promise<void> {
    const experiences: CvExperienceInputDto[] = (helper.experience || [])
      .map((item) => {
        const bulletLines = (item.bullets || []).map((bullet) => `- ${this.trimOrEmpty(bullet)}`).filter(Boolean);
        const description = [this.trimOrEmpty(item.description || ''), ...bulletLines].filter(Boolean).join('\n');
        return {
          title: this.trimOrEmpty(item.role),
          organization: this.trimOrEmpty(item.company),
          startDate: this.normalizeDateValue(item.startDate),
          endDate: this.normalizeDateValue(item.endDate),
          description,
          logoUrl: this.resolveLogoFromKey(item.logoKey),
          source: 'manual' as const,
          hidden: false
        };
      })
      .filter((item) => item.title);

    const education: CvEducationInputDto[] = (helper.education || [])
      .map((item) => ({
        degree: [this.trimOrEmpty(item.degree), this.trimOrEmpty(item.field)].filter(Boolean).join(' - '),
        institution: this.trimOrEmpty(item.school),
        year: this.extractYearOnly(item.endDate || item.startDate),
        logoUrl: this.resolveLogoFromKey(item.logoKey),
        source: 'manual' as const,
        hidden: false
      }))
      .filter((item) => item.degree);

    const publications: CvPublicationInputDto[] = [
      ...(helper.publications || []).map((item) => ({
        title: this.trimOrEmpty(item.title),
        venue: this.trimOrEmpty(item.venue || ''),
        year: this.extractYearOnly(item.year),
        doi: this.trimOrEmpty(item.doi || ''),
        url: this.trimOrEmpty(item.url || ''),
        source: 'manual' as const,
        hidden: false
      })),
      ...(helper.projects || []).map((item) => ({
        title: this.trimOrEmpty(item.name),
        venue: 'Project',
        year: this.extractYearOnly(item.startDate || item.endDate || ''),
        doi: '',
        url: this.trimOrEmpty(item.url || ''),
        source: 'manual' as const,
        hidden: false
      }))
    ].filter((item) => item.title);

    const skillsList = [
      ...(helper.skills?.languages || []),
      ...(helper.skills?.programming || []),
      ...(helper.skills?.tools || [])
    ];
    const uniqueSkills = [...new Set(skillsList.map((item) => this.trimOrEmpty(item)).filter(Boolean))];
    const skills: CvSkillInputDto[] = uniqueSkills.map((name) => ({
      name,
      source: 'manual',
      hidden: false
    }));

    await this.replaceExperiences(userId, experiences);
    await this.replaceEducation(userId, education);
    await this.replacePublications(userId, publications);
    await this.replaceSkills(userId, skills);
  }

  private parseLinkedinPositionsCsv(rawCsv: string): CvExperienceInputDto[] {
    const rows = this.parseCsvRows(rawCsv);
    return rows
      .map((row) => {
        const title = this.pickCsvField(row, ['title', 'position', 'job title', 'role']);
        const organization = this.pickCsvField(row, ['company name', 'company', 'organization', 'employer']);
        const startDate = this.normalizeDateValue(this.pickCsvField(row, ['started on', 'start date', 'from']));
        const endDateRaw = this.pickCsvField(row, ['finished on', 'end date', 'to']);
        const endDate = /present|current|actuel|maintenant/i.test(endDateRaw)
          ? ''
          : this.normalizeDateValue(endDateRaw);
        const location = this.pickCsvField(row, ['location']);
        const description = this.pickCsvField(row, ['description', 'notes', 'summary']);

        return {
          title: title || organization || 'Role',
          organization,
          startDate,
          endDate,
          description: [location, description].filter(Boolean).join(' | '),
          source: 'linkedin' as const
        };
      })
      .filter((item) => this.trimOrEmpty(item.title));
  }

  private parseLinkedinEducationCsv(rawCsv: string): CvEducationInputDto[] {
    const rows = this.parseCsvRows(rawCsv);
    return rows
      .map((row) => {
        const degree =
          this.pickCsvField(row, ['degree name', 'degree', 'field of study']) ||
          this.pickCsvField(row, ['program', 'title']);
        const institution = this.pickCsvField(row, ['school name', 'institution', 'university', 'school']);
        const endValue = this.pickCsvField(row, ['end date', 'finished on', 'graduation date', 'year']);
        const startValue = this.pickCsvField(row, ['start date', 'started on']);
        const year = this.extractYearOnly(endValue || startValue);

        return {
          degree: degree || institution || 'Degree',
          institution,
          year,
          source: 'linkedin' as const
        };
      })
      .filter((item) => this.trimOrEmpty(item.degree));
  }

  private parseLinkedinSkillsCsv(rawCsv: string): CvSkillInputDto[] {
    const rows = this.parseCsvRows(rawCsv);
    return rows
      .map((row) => ({
        name: this.pickCsvField(row, ['skill name', 'skill', 'name']),
        level: this.pickCsvField(row, ['level', 'proficiency']),
        source: 'linkedin' as const
      }))
      .filter((item) => this.trimOrEmpty(item.name));
  }

  private parseCsvRows(raw: string): Record<string, string>[] {
    const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    if (!text.trim()) return [];

    const rows: string[][] = [];
    let current = '';
    let row: string[] = [];
    let inQuotes = false;

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      const next = text[i + 1];

      if (ch === '"') {
        if (inQuotes && next === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
        continue;
      }

      if (!inQuotes && ch === ',') {
        row.push(current);
        current = '';
        continue;
      }

      if (!inQuotes && ch === '\n') {
        row.push(current);
        rows.push(row);
        row = [];
        current = '';
        continue;
      }

      current += ch;
    }

    row.push(current);
    if (row.some((cell) => this.trimOrEmpty(cell))) {
      rows.push(row);
    }

    if (!rows.length) return [];

    const headers = rows[0].map((header) => this.trimOrEmpty(header));
    return rows
      .slice(1)
      .map((values) => {
        const record: Record<string, string> = {};
        headers.forEach((header, index) => {
          if (!header) return;
          record[header] = this.trimOrEmpty(values[index] || '');
        });
        return record;
      })
      .filter((record) => Object.values(record).some(Boolean));
  }

  private pickCsvField(row: Record<string, string>, candidates: string[]): string {
    for (const candidate of candidates) {
      const wanted = this.key(candidate);
      for (const [rowKey, value] of Object.entries(row)) {
        if (this.key(rowKey) === wanted && this.trimOrEmpty(value)) {
          return this.trimOrEmpty(value);
        }
      }
    }
    return '';
  }

  private normalizeDateValue(value: CvJsonValue | undefined): string {
    const raw = this.trimOrEmpty(String(value || ''));
    if (!raw) return '';

    const direct = raw.match(/\b(19|20)\d{2}(?:-\d{2})?(?:-\d{2})?\b/);
    if (direct) {
      const parts = direct[0].split('-');
      if (parts.length >= 2) {
        parts[1] = parts[1].padStart(2, '0');
      }
      if (parts.length >= 3) {
        parts[2] = parts[2].padStart(2, '0');
      }
      return parts.join('-');
    }

    const yearMatch = raw.match(/\b(19|20)\d{2}\b/);
    if (!yearMatch) return '';
    const year = yearMatch[0];

    const monthMap: Record<string, string> = {
      jan: '01',
      feb: '02',
      mar: '03',
      apr: '04',
      may: '05',
      jun: '06',
      jul: '07',
      aug: '08',
      sep: '09',
      oct: '10',
      nov: '11',
      dec: '12'
    };
    const lower = raw.toLowerCase();
    const monthKey = Object.keys(monthMap).find((key) => lower.includes(key));
    if (monthKey) {
      return `${year}-${monthMap[monthKey]}`;
    }
    return year;
  }

  private extractYearOnly(value: CvJsonValue | undefined): string {
    const normalized = this.normalizeDateValue(value);
    const match = normalized.match(/\b(19|20)\d{2}\b/);
    return match?.[0] || '';
  }

  private extractLinkedinUrl(raw: string): string | undefined {
    const match = String(raw || '').match(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/[A-Za-z0-9\-_/%.?=&]+/i);
    const value = this.trimOrEmpty(match?.[0] || '');
    return value || undefined;
  }

  private normalizeLinkedinUrl(raw: string): string {
    return this.normalizeSocialProfileUrl(raw, 'linkedin');
  }

  private normalizeResearchGateUrl(raw: string): string {
    return this.normalizeSocialProfileUrl(raw, 'researchgate');
  }

  private normalizeSocialProfileUrl(raw: string, network: 'linkedin' | 'researchgate'): string {
    const trimmed = this.trimOrEmpty(raw);
    if (!trimmed) return '';
    const candidate = this.extractSocialProfileUrlCandidate(trimmed, network);
    const withProtocol = /^[a-z]+:\/\//i.test(candidate) ? candidate : `https://${candidate}`;

    let parsed: URL;
    try {
      parsed = new URL(withProtocol);
    } catch (_error) {
      throw new BadRequestException(network === 'linkedin' ? 'linkedin_url_invalid' : 'researchgate_url_invalid');
    }

    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new BadRequestException(network === 'linkedin' ? 'linkedin_url_invalid' : 'researchgate_url_invalid');
    }

    const host = parsed.hostname.toLowerCase();
    const isLinkedinHost = host === 'linkedin.com' || host.endsWith('.linkedin.com');
    const isLinkedinShortHost = host === 'lnkd.in' || host.endsWith('.lnkd.in');
    const isResearchGateHost = host === 'researchgate.net' || host.endsWith('.researchgate.net');
    const isAllowed = network === 'linkedin' ? (isLinkedinHost || isLinkedinShortHost) : isResearchGateHost;
    if (!isAllowed) {
      throw new BadRequestException(network === 'linkedin' ? 'linkedin_url_invalid' : 'researchgate_url_invalid');
    }

    parsed.hash = '';
    return parsed.toString();
  }

  private extractSocialProfileUrlCandidate(raw: string, network: 'linkedin' | 'researchgate'): string {
    const source = this.trimOrEmpty(raw);
    if (!source) return '';
    const patterns =
      network === 'linkedin'
        ? [
            /https?:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/[^\s<>"')]+/i,
            /https?:\/\/(?:[a-z0-9-]+\.)?lnkd\.in\/[^\s<>"')]+/i,
            /(?:[a-z0-9-]+\.)?linkedin\.com\/[^\s<>"')]+/i,
            /(?:[a-z0-9-]+\.)?lnkd\.in\/[^\s<>"')]+/i
          ]
        : [
            /https?:\/\/(?:[a-z0-9-]+\.)?researchgate\.net\/[^\s<>"')]+/i,
            /(?:[a-z0-9-]+\.)?researchgate\.net\/[^\s<>"')]+/i
          ];
    for (const pattern of patterns) {
      const match = source.match(pattern);
      if (match?.[0]) {
        return this.sanitizeSocialUrlToken(match[0]);
      }
    }
    return this.sanitizeSocialUrlToken(source);
  }

  private sanitizeSocialUrlToken(value: string): string {
    return this.trimOrEmpty(value).replace(/[),.;!?]+$/g, '');
  }

  private inferLinkedinProfileFromUrl(linkedinUrl: string): ParsedLinkedinFromUrl {
    const fullName = this.extractPersonNameFromProfileUrl(linkedinUrl, 'linkedin');
    const headline = fullName ? 'LinkedIn profile' : '';
    return {
      fullName: fullName || undefined,
      headline: headline || undefined,
      affiliation: undefined,
      bio: undefined,
      experiences: [],
      education: [],
      skills: []
    };
  }

  private inferResearchGateProfileFromUrl(researchGateUrl: string): ParsedResearchGateFromUrl {
    const fullName = this.extractPersonNameFromProfileUrl(researchGateUrl, 'researchgate');
    const headline = fullName ? 'Research profile' : '';
    return {
      fullName: fullName || undefined,
      headline: headline || undefined,
      affiliation: undefined,
      bio: undefined,
      publications: [],
      projects: []
    };
  }

  private extractPersonNameFromProfileUrl(url: string, network: 'linkedin' | 'researchgate'): string {
    const raw = this.trimOrEmpty(url);
    if (!raw) return '';
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch (_error) {
      return '';
    }

    const segments = parsed.pathname
      .split('/')
      .map((item) => this.trimOrEmpty(item))
      .filter(Boolean)
      .map((item) => this.safeDecodeURIComponent(item));

    if (!segments.length) return '';

    const primary =
      network === 'linkedin'
        ? this.pickLinkedinNameSegment(segments)
        : this.pickResearchGateNameSegment(segments);
    if (!primary) return '';

    const cleaned = primary
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\d{2,}$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return '';

    const tokens = cleaned
      .split(' ')
      .map((token) => token.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'.-]/g, '').trim())
      .filter((token) => token.length >= 2 && !this.isReservedProfileToken(token));
    if (tokens.length < 2) return '';

    const filtered = tokens.filter((token) => !this.isLikelyJobDescriptorToken(token));
    const nameTokens = (filtered.length >= 2 ? filtered : tokens).slice(0, 3);
    if (nameTokens.length < 2) return '';

    return nameTokens.map((token) => token.charAt(0).toUpperCase() + token.slice(1).toLowerCase()).join(' ');
  }

  private pickLinkedinNameSegment(segments: string[]): string {
    const inIndex = segments.findIndex((segment) => segment.toLowerCase() === 'in');
    if (inIndex >= 0 && segments[inIndex + 1]) {
      return segments[inIndex + 1];
    }
    const pubIndex = segments.findIndex((segment) => segment.toLowerCase() === 'pub');
    if (pubIndex >= 0 && segments[pubIndex + 1]) {
      return segments[pubIndex + 1];
    }
    return segments[segments.length - 1];
  }

  private pickResearchGateNameSegment(segments: string[]): string {
    const profileIndex = segments.findIndex((segment) => segment.toLowerCase() === 'profile');
    if (profileIndex >= 0 && segments[profileIndex + 1]) {
      return segments[profileIndex + 1];
    }
    const contributionsIndex = segments.findIndex((segment) => segment.toLowerCase() === 'scientific-contributions');
    if (contributionsIndex >= 0 && segments[contributionsIndex + 1]) {
      return segments[contributionsIndex + 1];
    }
    return segments[segments.length - 1];
  }

  private isReservedProfileToken(token: string): boolean {
    const normalized = token.toLowerCase();
    return [
      'profile',
      'linkedin',
      'researchgate',
      'scientific',
      'contributions',
      'publication',
      'publications',
      'project',
      'projects',
      'user'
    ].includes(normalized);
  }

  private isLikelyJobDescriptorToken(token: string): boolean {
    const normalized = token.toLowerCase();
    return [
      'phd',
      'ph.d',
      'msc',
      'm.sc',
      'bsc',
      'b.sc',
      'mba',
      'md',
      'dr',
      'doctor',
      'data',
      'scientist',
      'engineer',
      'developer',
      'architect',
      'manager',
      'consultant',
      'student',
      'researcher',
      'professor',
      'lead',
      'senior',
      'principal',
      'founder',
      'ceo',
      'cto',
      'coo',
      'owner',
      'freelance',
      'intern'
    ].includes(normalized);
  }

  private safeDecodeURIComponent(value: string): string {
    try {
      return decodeURIComponent(value);
    } catch (_error) {
      return value;
    }
  }

  private async fetchLinkedinPublicProfile(linkedinUrl: string): Promise<ParsedLinkedinFromUrl> {
    const html = await this.fetchPublicProfileHtml(linkedinUrl);
    const titleTag = this.extractHtmlTitle(html);
    const ogTitle = this.extractMetaContent(html, 'property', 'og:title') || this.extractMetaContent(html, 'name', 'twitter:title');
    const metaDescription =
      this.extractMetaContent(html, 'property', 'og:description') ||
      this.extractMetaContent(html, 'name', 'description');
    if (this.isLikelyLinkedinAuthWall(ogTitle || titleTag, metaDescription, html)) {
      return this.inferLinkedinProfileFromUrl(linkedinUrl);
    }
    const jsonLdNodes = this.extractJsonLdNodes(html);

    let fullName = this.extractLinkedinNameFromTitle(ogTitle || titleTag);
    let headline = this.extractLinkedinHeadlineFromTitle(ogTitle || titleTag);
    let affiliation = this.extractAffiliationFromText(metaDescription);
    let bio = this.trimOrEmpty(metaDescription || '');

    const experiences: CvExperienceInputDto[] = [];
    const education: CvEducationInputDto[] = [];
    const skills: CvSkillInputDto[] = [];

    for (const node of jsonLdNodes) {
      if (!this.isJsonLdType(node, 'person')) continue;

      fullName = fullName || this.trimOrEmpty(this.firstString(node['name']) || '');
      headline =
        headline ||
        this.trimOrEmpty(this.firstString(node['jobTitle']) || this.firstString(node['headline']) || '');
      affiliation =
        affiliation ||
        this.extractEntityName(node['worksFor']) ||
        this.extractEntityName(node['affiliation']);
      bio = bio || this.trimOrEmpty(this.firstString(node['description']) || '');

      const knowsAbout = this.stringList(node['knowsAbout']);
      for (const name of knowsAbout) {
        const skillName = this.trimOrEmpty(name);
        if (!skillName) continue;
        skills.push({
          name: skillName,
          source: 'linkedin'
        });
      }

      const alumni = Array.isArray(node['alumniOf'])
        ? node['alumniOf']
        : node['alumniOf']
          ? [node['alumniOf']]
          : [];
      for (const item of alumni) {
        const school = this.extractEntityName(item);
        if (!school) continue;
        education.push({
          degree: school,
          institution: school,
          source: 'linkedin'
        });
      }

      const occupations = Array.isArray(node['hasOccupation'])
        ? node['hasOccupation']
        : node['hasOccupation']
          ? [node['hasOccupation']]
          : [];
      for (const item of occupations) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          continue;
        }
        const occupation = item as CvJsonRecord;
        const title = this.trimOrEmpty(this.firstString(occupation['name']) || this.firstString(occupation['jobTitle']) || '');
        const organization =
          this.extractEntityName(occupation['worksFor']) ||
          this.extractEntityName(occupation['organization']) ||
          this.extractEntityName(occupation['occupationLocation']);
        if (!title && !organization) continue;
        experiences.push({
          title: title || organization || 'Role',
          organization,
          source: 'linkedin'
        });
      }
    }

    const scanned = this.scanLinkedinPageContent(html, linkedinUrl);
    fullName = fullName || scanned.fullName || '';
    headline = headline || scanned.headline || '';
    affiliation = affiliation || scanned.affiliation || '';
    bio = bio || scanned.bio || '';
    experiences.push(...scanned.experiences);
    education.push(...scanned.education);
    skills.push(...scanned.skills);

    if (!headline) {
      headline = this.extractLinkedinHeadlineFromDescription(metaDescription);
    }
    if (!affiliation) {
      affiliation = this.extractAffiliationFromText(headline);
    }

    if ((headline || affiliation) && !experiences.length) {
      experiences.push({
        title: headline || 'Role',
        organization: affiliation || '',
        source: 'linkedin'
      });
    }

    const dedupedExperiences = new Map<string, CvExperienceInputDto>();
    for (const item of experiences) {
      const key = this.experienceKey(
        this.trimOrEmpty(item.title || ''),
        this.trimOrEmpty(item.organization || ''),
        this.trimOrEmpty(item.startDate || ''),
        this.trimOrEmpty(item.endDate || '')
      );
      if (key && !dedupedExperiences.has(key)) {
        dedupedExperiences.set(key, item);
      }
    }

    const dedupedEducation = new Map<string, CvEducationInputDto>();
    for (const item of education) {
      const key = this.educationKey(
        this.trimOrEmpty(item.degree || ''),
        this.trimOrEmpty(item.institution || ''),
        this.trimOrEmpty(item.year || '')
      );
      if (key && !dedupedEducation.has(key)) {
        dedupedEducation.set(key, item);
      }
    }

    const dedupedSkills = new Map<string, CvSkillInputDto>();
    for (const item of skills) {
      const key = this.skillKey(this.trimOrEmpty(item.name || ''));
      if (key && !dedupedSkills.has(key)) {
        dedupedSkills.set(key, item);
      }
    }

    return {
      fullName: fullName || undefined,
      headline: headline || undefined,
      affiliation: affiliation || undefined,
      bio: bio || undefined,
      experiences: [...dedupedExperiences.values()],
      education: [...dedupedEducation.values()],
      skills: [...dedupedSkills.values()]
    };
  }

  private async fetchResearchGatePublicProfile(researchGateUrl: string): Promise<ParsedResearchGateFromUrl> {
    const html = await this.fetchPublicProfileHtml(researchGateUrl);
    const titleTag = this.extractHtmlTitle(html);
    const ogTitle = this.extractMetaContent(html, 'property', 'og:title') || this.extractMetaContent(html, 'name', 'twitter:title');
    const metaDescription =
      this.extractMetaContent(html, 'property', 'og:description') ||
      this.extractMetaContent(html, 'name', 'description');
    if (this.isLikelyResearchGateBlockedPage(ogTitle || titleTag, html)) {
      return this.inferResearchGateProfileFromUrl(researchGateUrl);
    }
    const jsonLdNodes = this.extractJsonLdNodes(html);

    let fullName = this.extractResearchGateNameFromTitle(ogTitle || titleTag);
    let affiliation = this.extractAffiliationFromText(metaDescription);
    let headline = this.extractLinkedinHeadlineFromDescription(metaDescription);
    let bio = this.trimOrEmpty(metaDescription || '');

    const publications: CvPublicationInputDto[] = [];
    const projects: CvPublicationInputDto[] = [];

    for (const node of jsonLdNodes) {
      if (this.isJsonLdType(node, 'person')) {
        fullName = fullName || this.trimOrEmpty(this.firstString(node['name']) || '');
        affiliation =
          affiliation ||
          this.extractEntityName(node['affiliation']) ||
          this.extractEntityName(node['worksFor']);
        headline =
          headline ||
          this.trimOrEmpty(this.firstString(node['jobTitle']) || this.firstString(node['headline']) || '');
        bio = bio || this.trimOrEmpty(this.firstString(node['description']) || '');
        continue;
      }

      if (this.isJsonLdType(node, 'scholarlyarticle') || this.isJsonLdType(node, 'article') || this.isJsonLdType(node, 'creativework')) {
        const parsed = this.extractPublicationFromJsonLd(node, 'rg');
        if (parsed) {
          publications.push(parsed);
        }
        continue;
      }

      if (this.isJsonLdType(node, 'project')) {
        const parsed = this.extractPublicationFromJsonLd(node, 'rg');
        if (parsed) {
          projects.push({
            ...parsed,
            venue: parsed.venue || 'Project'
          });
        }
      }
    }

    const scanned = this.scanResearchGatePageContent(html, researchGateUrl);
    fullName = fullName || scanned.fullName || '';
    headline = headline || scanned.headline || '';
    affiliation = affiliation || scanned.affiliation || '';
    bio = bio || scanned.bio || '';
    publications.push(...scanned.publications);
    projects.push(...scanned.projects);

    const fallbackPublications = this.extractResearchGateLinkPublications(html, 'publication', researchGateUrl);
    const fallbackProjects = this.extractResearchGateLinkPublications(html, 'project', researchGateUrl).map((item) => ({
      ...item,
      venue: item.venue || 'Project'
    }));
    publications.push(...fallbackPublications);
    projects.push(...fallbackProjects);

    const dedupedPublications = new Map<string, CvPublicationInputDto>();
    for (const item of publications) {
      const key = this.publicationKey(
        this.trimOrEmpty(item.title || ''),
        this.trimOrEmpty(item.venue || ''),
        this.trimOrEmpty(item.year || ''),
        this.trimOrEmpty(item.doi || '')
      );
      if (key && !dedupedPublications.has(key)) {
        dedupedPublications.set(key, item);
      }
    }

    const dedupedProjects = new Map<string, CvPublicationInputDto>();
    for (const item of projects) {
      const key = this.publicationKey(
        this.trimOrEmpty(item.title || ''),
        this.trimOrEmpty(item.venue || 'Project'),
        this.trimOrEmpty(item.year || ''),
        this.trimOrEmpty(item.doi || '')
      );
      if (key && !dedupedProjects.has(key)) {
        dedupedProjects.set(key, item);
      }
    }

    return {
      fullName: fullName || undefined,
      headline: headline || undefined,
      affiliation: affiliation || undefined,
      bio: bio || undefined,
      publications: [...dedupedPublications.values()],
      projects: [...dedupedProjects.values()]
    };
  }

  private async fetchPublicProfileHtml(url: string): Promise<string> {
    const host = this.extractHostname(url);
    const shouldTryBrowserFallback = this.shouldUseBrowserProfileFetch(host);
    if (shouldTryBrowserFallback) {
      const browserHtml = await this.fetchProfileHtmlViaBrowser(url);
      if (browserHtml) {
        return browserHtml;
      }
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CV_PROFILE_FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: this.buildProfileFetchHeaders()
      });
      if (!response.ok) {
        if (shouldTryBrowserFallback) {
          const browserHtml = await this.fetchProfileHtmlViaBrowser(url);
          if (browserHtml) {
            return browserHtml;
          }
        }
        if (this.isLinkedinHost(host) && [403, 429, 999].includes(response.status)) {
          throw new BadRequestException('linkedin_profile_blocked_use_zip');
        }
        if (this.isResearchGateHost(host) && [403, 429].includes(response.status)) {
          throw new BadRequestException('researchgate_profile_blocked_limited');
        }
        throw new BadRequestException(`Unable to fetch profile URL (${response.status})`);
      }
      const contentType = this.trimOrEmpty(response.headers.get('content-type') || '').toLowerCase();
      if (contentType && !contentType.includes('text/html')) {
        throw new BadRequestException('Profile URL did not return HTML content');
      }
      const html = await response.text();
      if (!this.trimOrEmpty(html)) {
        if (shouldTryBrowserFallback) {
          const browserHtml = await this.fetchProfileHtmlViaBrowser(url);
          if (browserHtml) {
            return browserHtml;
          }
        }
        throw new BadRequestException('Profile URL returned empty content');
      }
      return html.slice(0, CV_PROFILE_FETCH_MAX_HTML_BYTES);
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      const errorName = error instanceof Error ? error.name : '';
      if (errorName === 'AbortError') {
        if (shouldTryBrowserFallback) {
          const browserHtml = await this.fetchProfileHtmlViaBrowser(url);
          if (browserHtml) {
            return browserHtml;
          }
        }
        throw new BadRequestException('Profile request timed out');
      }
      if (shouldTryBrowserFallback) {
        const browserHtml = await this.fetchProfileHtmlViaBrowser(url);
        if (browserHtml) {
          return browserHtml;
        }
      }
      throw new BadRequestException('Unable to fetch profile URL');
    } finally {
      clearTimeout(timeout);
    }
  }

  private shouldUseBrowserProfileFetch(hostname: string): boolean {
    if (!CV_PROFILE_BROWSER_FALLBACK_ENABLED) return false;
    return this.isLinkedinHost(hostname) || this.isResearchGateHost(hostname);
  }

  private async fetchProfileHtmlViaBrowser(url: string): Promise<string | null> {
    let browser: BrowserLike | null = null;
    let context: BrowserContextLike | null = null;
    try {
      const requireFn = Function('return require')() as NodeJS.Require;
      let playwright: PlaywrightLike | null = null;
      try {
        playwright = requireFn('playwright') as PlaywrightLike;
      } catch (_error) {
        try {
          playwright = requireFn('playwright-core') as PlaywrightLike;
        } catch (_innerError) {
          return null;
        }
      }

      const chromium = playwright?.chromium;
      if (!chromium) return null;

      const launchOptions: Record<string, CvJsonValue> = {
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-blink-features=AutomationControlled',
          '--disable-dev-shm-usage'
        ]
      };
      const executablePath = this.resolveBrowserExecutablePath();
      if (executablePath) {
        launchOptions['executablePath'] = executablePath;
      }
      browser = await chromium.launch(launchOptions);
      const headers = this.buildProfileFetchHeaders();
      context = await browser.newContext({
        userAgent: headers['User-Agent'],
        locale: 'fr-FR',
        javaScriptEnabled: true,
        timezoneId: 'Europe/Paris',
        colorScheme: 'light',
        viewport: { width: 1366, height: 768 },
        extraHTTPHeaders: {
          'accept-language': headers['Accept-Language'] || 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7'
        }
      });
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      });
      const page = await context.newPage();
      await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: CV_PROFILE_BROWSER_NAV_TIMEOUT_MS
      });
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
      await page.waitForTimeout(CV_PROFILE_BROWSER_WAIT_MS);
      const html = this.trimOrEmpty(await page.content());
      if (!html) return null;
      return html.slice(0, CV_PROFILE_FETCH_MAX_HTML_BYTES);
    } catch (_error) {
      return null;
    } finally {
      try {
        await context?.close();
      } catch (_error) {
        // no-op
      }
      try {
        await browser?.close();
      } catch (_error) {
        // no-op
      }
    }
  }

  private resolveBrowserExecutablePath(): string | undefined {
    const configured = this.trimOrEmpty(process.env.CV_PROFILE_BROWSER_EXECUTABLE || '');
    return configured || undefined;
  }

  private hasMeaningfulLinkedinData(parsed: ParsedLinkedinFromUrl | null): boolean {
    if (!parsed) return false;
    return Boolean(
      this.isLikelyPersonFullName(parsed.fullName || '') ||
        parsed.experiences.length ||
        parsed.education.length ||
        parsed.skills.length
    );
  }

  private hasMeaningfulResearchGateData(parsed: ParsedResearchGateFromUrl | null): boolean {
    if (!parsed) return false;
    return Boolean(
      this.isLikelyPersonFullName(parsed.fullName || '') ||
        parsed.publications.length ||
        parsed.projects.length
    );
  }

  private extractHostname(url: string): string {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch (_error) {
      return '';
    }
  }

  private isLinkedinHost(hostname: string): boolean {
    return hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com') || hostname === 'lnkd.in' || hostname.endsWith('.lnkd.in');
  }

  private isResearchGateHost(hostname: string): boolean {
    return hostname === 'researchgate.net' || hostname.endsWith('.researchgate.net');
  }

  private buildProfileFetchHeaders(): Record<string, string> {
    return {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    };
  }

  private extractHtmlTitle(html: string): string {
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return this.cleanHtmlText(match?.[1] || '');
  }

  private extractMetaContent(html: string, attrType: 'name' | 'property', attrValue: string): string {
    const escapedAttr = this.escapeRegex(attrValue);
    const patternA = new RegExp(
      `<meta[^>]*${attrType}\\s*=\\s*["']${escapedAttr}["'][^>]*content\\s*=\\s*["']([\\s\\S]*?)["'][^>]*>`,
      'i'
    );
    const patternB = new RegExp(
      `<meta[^>]*content\\s*=\\s*["']([\\s\\S]*?)["'][^>]*${attrType}\\s*=\\s*["']${escapedAttr}["'][^>]*>`,
      'i'
    );
    const match = html.match(patternA) || html.match(patternB);
    return this.cleanHtmlText(match?.[1] || '');
  }

  private extractJsonLdNodes(html: string): JsonLdNode[] {
    const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    const nodes: JsonLdNode[] = [];
    let match: RegExpExecArray | null = null;

    while ((match = scriptRegex.exec(html)) !== null) {
      const content = this.trimOrEmpty(this.decodeHtmlEntities(match[1] || ''));
      if (!content) continue;
      try {
        const parsed = JSON.parse(content);
        nodes.push(...this.flattenJsonLdNodes(parsed));
      } catch (_error) {
        continue;
      }
    }

    return nodes;
  }

  private scanLinkedinPageContent(html: string, _baseUrl: string): ParsedLinkedinFromUrl {
    const raw = this.decodeHtmlEntities(html);
    const text = this.cleanHtmlText(html);

    const firstName = this.pickFirstRegexValue(raw, [/"firstName"\s*:\s*"([^"]{1,120})"/i, /"givenName"\s*:\s*"([^"]{1,120})"/i]);
    const lastName = this.pickFirstRegexValue(raw, [/"lastName"\s*:\s*"([^"]{1,120})"/i, /"familyName"\s*:\s*"([^"]{1,120})"/i]);
    const fullNameCandidate = [firstName, lastName].filter(Boolean).join(' ').trim();
    const fullName = this.isLikelyHumanName(fullNameCandidate) ? fullNameCandidate : '';

    const headline = this.pickFirstRegexValue(raw, [/"headline"\s*:\s*"([^"]{2,220})"/i, /"occupation"\s*:\s*"([^"]{2,220})"/i]);
    const affiliation = this.pickFirstRegexValue(raw, [/"companyName"\s*:\s*"([^"]{2,220})"/i, /"company"\s*:\s*"([^"]{2,220})"/i]);
    const bio = this.pickFirstRegexValue(raw, [/"summary"\s*:\s*"([^"]{8,500})"/i, /"description"\s*:\s*"([^"]{8,500})"/i]);
    const heuristic = this.extractLinkedinSectionHeuristics(text);

    const experiences = [
      ...this.extractLinkedinExperiencesFromRaw(raw),
      ...heuristic.experiences
    ];
    const education = [
      ...this.extractLinkedinEducationFromRaw(raw),
      ...heuristic.education
    ];
    const skills = [
      ...this.extractLinkedinSkillsFromRaw(raw),
      ...heuristic.skills
    ];

    return {
      fullName: fullName || undefined,
      headline: headline || undefined,
      affiliation: affiliation || undefined,
      bio: bio || undefined,
      experiences,
      education,
      skills
    };
  }

  private scanResearchGatePageContent(html: string, baseUrl: string): ParsedResearchGateFromUrl {
    const raw = this.decodeHtmlEntities(html);
    const text = this.cleanHtmlText(html);

    const fullNameCandidate = this.pickFirstRegexValue(raw, [/"fullName"\s*:\s*"([^"]{2,180})"/i, /"name"\s*:\s*"([^"]{2,180})"/i]);
    const fullName = this.isLikelyHumanName(fullNameCandidate) ? fullNameCandidate : '';
    const affiliation = this.pickFirstRegexValue(raw, [/"institution"\s*:\s*"([^"]{2,220})"/i, /"affiliation"\s*:\s*"([^"]{2,220})"/i]);
    const headline = this.pickFirstRegexValue(raw, [/"jobTitle"\s*:\s*"([^"]{2,220})"/i, /"position"\s*:\s*"([^"]{2,220})"/i]);
    const bio = this.pickFirstRegexValue(raw, [/"description"\s*:\s*"([^"]{8,500})"/i]);

    const publications = [
      ...this.extractResearchGatePublicationsFromCitationMeta(html),
      ...this.extractResearchGatePublicationsFromRaw(raw)
    ];
    const projects = this.extractResearchGateSectionHeuristics(text, baseUrl).projects;

    return {
      fullName: fullName || undefined,
      headline: headline || undefined,
      affiliation: affiliation || undefined,
      bio: bio || undefined,
      publications,
      projects
    };
  }

  private extractLinkedinExperiencesFromRaw(raw: string): CvExperienceInputDto[] {
    const output: CvExperienceInputDto[] = [];
    const patterns = [
      /"title"\s*:\s*"([^"]{2,180})"[\s\S]{0,380}?"companyName"\s*:\s*"([^"]{2,220})"/gi,
      /"companyName"\s*:\s*"([^"]{2,220})"[\s\S]{0,380}?"title"\s*:\s*"([^"]{2,180})"/gi
    ];

    for (const pattern of patterns) {
      let match: RegExpExecArray | null = null;
      while ((match = pattern.exec(raw)) !== null) {
        const a = this.cleanExtractedToken(match[1] || '');
        const b = this.cleanExtractedToken(match[2] || '');
        const [title, organization] = pattern.source.startsWith('"title"') ? [a, b] : [b, a];
        if (!title && !organization) continue;

        const snippet = match[0] || '';
        const startDate = this.parseYearFromSnippet(snippet, /"startDate"[\s\S]{0,100}?"year"\s*:\s*(\d{4})/i);
        const endDate = this.parseYearFromSnippet(snippet, /"endDate"[\s\S]{0,100}?"year"\s*:\s*(\d{4})/i);
        output.push({
          title: title || organization || 'Role',
          organization: organization || '',
          startDate,
          endDate,
          source: 'linkedin'
        });
      }
    }

    const deduped = new Map<string, CvExperienceInputDto>();
    for (const item of output) {
      const key = this.experienceKey(item.title, item.organization || '', item.startDate || '', item.endDate || '');
      if (key && !deduped.has(key)) {
        deduped.set(key, item);
      }
    }
    return [...deduped.values()];
  }

  private extractLinkedinEducationFromRaw(raw: string): CvEducationInputDto[] {
    const output: CvEducationInputDto[] = [];
    const patterns = [
      /"schoolName"\s*:\s*"([^"]{2,220})"[\s\S]{0,320}?"degreeName"\s*:\s*"([^"]{1,220})"/gi,
      /"degreeName"\s*:\s*"([^"]{1,220})"[\s\S]{0,320}?"schoolName"\s*:\s*"([^"]{2,220})"/gi
    ];

    for (const pattern of patterns) {
      let match: RegExpExecArray | null = null;
      while ((match = pattern.exec(raw)) !== null) {
        const a = this.cleanExtractedToken(match[1] || '');
        const b = this.cleanExtractedToken(match[2] || '');
        const [institution, degree] = pattern.source.startsWith('"schoolName"') ? [a, b] : [b, a];
        if (!institution && !degree) continue;
        const snippet = match[0] || '';
        const year =
          this.parseYearFromSnippet(snippet, /"endDate"[\s\S]{0,100}?"year"\s*:\s*(\d{4})/i) ||
          this.parseYearFromSnippet(snippet, /"startDate"[\s\S]{0,100}?"year"\s*:\s*(\d{4})/i);

        output.push({
          degree: degree || institution || 'Degree',
          institution: institution || '',
          year,
          source: 'linkedin'
        });
      }
    }

    const deduped = new Map<string, CvEducationInputDto>();
    for (const item of output) {
      const key = this.educationKey(item.degree, item.institution || '', item.year || '');
      if (key && !deduped.has(key)) {
        deduped.set(key, item);
      }
    }
    return [...deduped.values()];
  }

  private extractLinkedinSkillsFromRaw(raw: string): CvSkillInputDto[] {
    const output: CvSkillInputDto[] = [];
    const patterns = [
      /"skill(?:Name)?"\s*:\s*"([^"]{2,80})"/gi,
      /fs_skill[\s\S]{0,140}?"name"\s*:\s*"([^"]{2,80})"/gi
    ];

    for (const pattern of patterns) {
      let match: RegExpExecArray | null = null;
      while ((match = pattern.exec(raw)) !== null) {
        const name = this.cleanExtractedToken(match[1] || '');
        if (!name || name.length > 80) continue;
        output.push({
          name,
          source: 'linkedin'
        });
      }
    }

    const deduped = new Map<string, CvSkillInputDto>();
    for (const item of output) {
      const key = this.skillKey(item.name);
      if (key && !deduped.has(key)) {
        deduped.set(key, item);
      }
    }
    return [...deduped.values()];
  }

  private extractLinkedinSectionHeuristics(text: string): {
    experiences: CvExperienceInputDto[];
    education: CvEducationInputDto[];
    skills: CvSkillInputDto[];
  } {
    const lines = this.toLinesForHeuristic(text);
    const experiences: CvExperienceInputDto[] = [];
    const education: CvEducationInputDto[] = [];
    const skills: CvSkillInputDto[] = [];
    let section: 'experience' | 'education' | 'skills' | '' = '';
    let rowBudget = 0;

    for (const line of lines) {
      const normalized = this.normalizeLoose(line);
      if (this.isSectionMarker(normalized, ['experience', 'experiences', 'expérience'])) {
        section = 'experience';
        rowBudget = 80;
        continue;
      }
      if (this.isSectionMarker(normalized, ['education', 'formation'])) {
        section = 'education';
        rowBudget = 60;
        continue;
      }
      if (this.isSectionMarker(normalized, ['skills', 'competences', 'compétences'])) {
        section = 'skills';
        rowBudget = 50;
        continue;
      }
      if (!section || !rowBudget) continue;
      rowBudget -= 1;

      if (section === 'skills') {
        const parts = line.split(/[|,;•]/g).map((item) => this.trimOrEmpty(item)).filter(Boolean);
        for (const part of parts) {
          if (part.length < 2 || part.length > 60) continue;
          if (/^(experience|education|formation|skills?)$/i.test(part)) continue;
          skills.push({ name: part, source: 'linkedin' });
        }
        continue;
      }

      if (section === 'experience') {
        const atMatch = line.match(/^(.+?)\s+(?:at|chez)\s+(.+)$/i);
        if (atMatch) {
          experiences.push({
            title: this.trimOrEmpty(atMatch[1]),
            organization: this.trimOrEmpty(atMatch[2]),
            source: 'linkedin'
          });
          continue;
        }
      }

      if (section === 'education') {
        const split = line.split(/\s+-\s+/).map((item) => this.trimOrEmpty(item)).filter(Boolean);
        if (split.length >= 2) {
          education.push({
            degree: split[0],
            institution: split[1],
            year: this.extractYearOnly(split.slice(2).join(' ')),
            source: 'linkedin'
          });
        }
      }
    }

    return { experiences, education, skills };
  }

  private extractResearchGatePublicationsFromCitationMeta(html: string): CvPublicationInputDto[] {
    const titles = this.extractMetaContents(html, 'name', 'citation_title');
    const journals = this.extractMetaContents(html, 'name', 'citation_journal_title');
    const dates = this.extractMetaContents(html, 'name', 'citation_publication_date');
    const dois = this.extractMetaContents(html, 'name', 'citation_doi');
    const urls = [
      ...this.extractMetaContents(html, 'name', 'citation_public_url'),
      ...this.extractMetaContents(html, 'name', 'citation_pdf_url')
    ];

    const output: CvPublicationInputDto[] = [];
    for (let i = 0; i < titles.length; i += 1) {
      const title = this.cleanExtractedToken(titles[i] || '');
      if (!title || !this.isLikelyPublicationTitle(title)) continue;
      output.push({
        title,
        venue: this.cleanExtractedToken(journals[i] || ''),
        year: this.extractYearOnly(dates[i] || ''),
        doi: this.normalizeDoi(dois[i] || ''),
        url: this.cleanExtractedToken(urls[i] || ''),
        source: 'rg'
      });
    }
    return output;
  }

  private extractResearchGatePublicationsFromRaw(raw: string): CvPublicationInputDto[] {
    const output: CvPublicationInputDto[] = [];
    const patterns = [
      /"title"\s*:\s*"([^"]{8,260})"[\s\S]{0,260}?"doi"\s*:\s*"([^"]{4,140})"/gi,
      /"title"\s*:\s*"([^"]{8,260})"[\s\S]{0,260}?"year"\s*:\s*"?((?:19|20)\d{2})"?/gi
    ];

    for (const pattern of patterns) {
      let match: RegExpExecArray | null = null;
      while ((match = pattern.exec(raw)) !== null) {
        const title = this.cleanExtractedToken(match[1] || '');
        if (!title || !this.isLikelyPublicationTitle(title)) continue;
        const snippet = match[0] || '';
        const year = this.extractYearOnly(match[2] || this.parseYearFromSnippet(snippet, /\b(19|20)\d{2}\b/i));
        const doi =
          pattern.source.includes('"doi"')
            ? this.normalizeDoi(this.cleanExtractedToken(match[2] || ''))
            : this.normalizeDoi(this.pickFirstRegexValue(snippet, [/"doi"\s*:\s*"([^"]{4,140})"/i]));
        const journal = this.pickFirstRegexValue(snippet, [/"journal"\s*:\s*"([^"]{2,220})"/i, /"venue"\s*:\s*"([^"]{2,220})"/i]);
        const url = this.pickFirstRegexValue(snippet, [/"url"\s*:\s*"([^"]{8,300})"/i]);
        output.push({
          title,
          venue: journal || undefined,
          year: year || undefined,
          doi: doi || undefined,
          url: url || (doi ? `https://doi.org/${doi}` : undefined),
          source: 'rg'
        });
      }
    }

    const deduped = new Map<string, CvPublicationInputDto>();
    for (const item of output) {
      const key = this.publicationKey(item.title, item.venue || '', item.year || '', item.doi || '');
      if (key && !deduped.has(key)) {
        deduped.set(key, item);
      }
    }
    return [...deduped.values()];
  }

  private extractResearchGateSectionHeuristics(text: string, _baseUrl: string): { projects: CvPublicationInputDto[] } {
    const lines = this.toLinesForHeuristic(text);
    const projects: CvPublicationInputDto[] = [];
    let section: 'project' | '' = '';
    let rowBudget = 0;

    for (const line of lines) {
      const normalized = this.normalizeLoose(line);
      if (this.isSectionMarker(normalized, ['project', 'projects', 'projet', 'projets'])) {
        section = 'project';
        rowBudget = 70;
        continue;
      }
      if (!section || !rowBudget) continue;
      rowBudget -= 1;
      if (line.length < 5 || line.length > 260) continue;
      if (!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(line)) continue;
      if (/^(show|read|more|less|view|all)$/i.test(line)) continue;

      projects.push({
        title: line,
        venue: 'Project',
        year: this.extractYearOnly(line) || undefined,
        source: 'rg'
      });
    }

    return { projects };
  }

  private extractMetaContents(html: string, attrType: 'name' | 'property', attrValue: string): string[] {
    const out: string[] = [];
    const tags = html.match(/<meta\s+[^>]*>/gi) || [];
    const wanted = attrValue.toLowerCase();

    for (const tag of tags) {
      const currentAttr = this.extractHtmlAttribute(tag, attrType).toLowerCase();
      if (!currentAttr || currentAttr !== wanted) continue;
      const content = this.cleanExtractedToken(this.extractHtmlAttribute(tag, 'content'));
      if (content) out.push(content);
    }

    return [...new Set(out)];
  }

  private extractHtmlAttribute(tag: string, attrName: string): string {
    const escaped = this.escapeRegex(attrName);
    const match = tag.match(new RegExp(`${escaped}\\s*=\\s*["']([^"']*)["']`, 'i'));
    return this.trimOrEmpty(match?.[1] || '');
  }

  private pickFirstRegexValue(source: string, patterns: RegExp[]): string {
    for (const pattern of patterns) {
      const match = source.match(pattern);
      const groups = match && match.length > 1 ? match[1] : '';
      const value = this.cleanExtractedToken(groups || '');
      if (value) return value;
    }
    return '';
  }

  private cleanExtractedToken(value: string): string {
    const decoded = this.decodeJsonEscapes(this.trimOrEmpty(value || ''));
    if (!decoded) return '';
    const cleaned = this.cleanHtmlText(decoded).replace(/\s+/g, ' ').trim();
    if (!cleaned) return '';
    if (cleaned.length > 420) return cleaned.slice(0, 420).trim();
    return cleaned;
  }

  private decodeJsonEscapes(value: string): string {
    return String(value || '')
      .replace(/\\u([0-9a-fA-F]{4})/g, (_all, code) => String.fromCharCode(parseInt(code, 16)))
      .replace(/\\n/g, ' ')
      .replace(/\\r/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\"/g, '"')
      .replace(/\\\//g, '/')
      .replace(/\\\\/g, '\\');
  }

  private parseYearFromSnippet(text: string, pattern: RegExp): string {
    const match = text.match(pattern);
    return this.extractYearOnly(match?.[1] || match?.[0] || '');
  }

  private toLinesForHeuristic(text: string): string[] {
    return String(text || '')
      .split(/\n|\r/)
      .map((line) => this.trimOrEmpty(line))
      .filter((line) => Boolean(line) && line.length >= 2 && line.length <= 260)
      .slice(0, 2500);
  }

  private normalizeLoose(value: string): string {
    return String(value || '')
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .toLowerCase()
      .trim();
  }

  private isSectionMarker(normalizedLine: string, labels: string[]): boolean {
    const normalized = this.normalizeLoose(normalizedLine);
    return labels.some((label) => normalized === this.normalizeLoose(label));
  }

  private isLikelyPublicationTitle(value: string): boolean {
    const cleaned = this.trimOrEmpty(value);
    if (!cleaned) return false;
    if (cleaned.length < 8) return false;
    const lowered = cleaned.toLowerCase();
    if (/(researchgate|linkedin|cookie|privacy|sign in|log in|register|join now)/i.test(lowered)) return false;
    return /[A-Za-zÀ-ÖØ-öø-ÿ]/.test(cleaned);
  }

  private isLikelyHumanName(value: string): boolean {
    const cleaned = this.trimOrEmpty(value);
    if (!cleaned) return false;
    if (cleaned.length < 4 || cleaned.length > 120) return false;
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length < 2 || parts.length > 5) return false;
    return parts.every((part) => /^[A-Za-zÀ-ÖØ-öø-ÿ'.-]+$/.test(part));
  }

  private flattenJsonLdNodes(value: CvJsonValue | undefined): JsonLdNode[] {
    if (!value) return [];
    if (Array.isArray(value)) {
      return value.flatMap((item) => this.flattenJsonLdNodes(item));
    }
    if (typeof value !== 'object') return [];
    const record = value as JsonLdNode;
    const current = [record];
    const graph = Array.isArray(record['@graph']) ? record['@graph'].flatMap((item) => this.flattenJsonLdNodes(item)) : [];
    return [...current, ...graph];
  }

  private isJsonLdType(node: JsonLdNode, expectedType: string): boolean {
    const type = node?.['@type'];
    const expected = expectedType.toLowerCase();
    if (typeof type === 'string') {
      return type.toLowerCase().includes(expected);
    }
    if (Array.isArray(type)) {
      return type.some((item) => typeof item === 'string' && item.toLowerCase().includes(expected));
    }
    return false;
  }

  private extractEntityName(value: CvJsonValue | undefined): string {
    if (!value) return '';
    if (typeof value === 'string') {
      return this.cleanHtmlText(value);
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        const candidate = this.extractEntityName(item);
        if (candidate) return candidate;
      }
      return '';
    }
    if (typeof value === 'object') {
      const record = value as CvJsonRecord;
      return (
        this.cleanHtmlText(this.firstString(record['name'])) ||
        this.cleanHtmlText(this.firstString(record['legalName'])) ||
        this.cleanHtmlText(this.firstString(record['title']))
      );
    }
    return '';
  }

  private extractPublicationFromJsonLd(
    node: JsonLdNode,
    source: 'rg' | 'orcid' | 'linkedin' | 'manual'
  ): CvPublicationInputDto | null {
    const title =
      this.cleanHtmlText(this.firstString(node['name'])) ||
      this.cleanHtmlText(this.firstString(node['headline'])) ||
      this.cleanHtmlText(this.firstString(node['title']));
    if (!title) return null;

    const venue =
      this.extractEntityName(node['isPartOf']) ||
      this.extractEntityName(node['publisher']) ||
      this.cleanHtmlText(this.firstString(node['journal']));

    const year = this.extractYearOnly(
      this.cleanHtmlText(this.firstString(node['datePublished'])) || this.cleanHtmlText(this.firstString(node['dateCreated']))
    );

    const identifier = node['identifier'];
    const doiFromIdentifier = this.extractDoiFromIdentifier(identifier);
    const doi = this.normalizeDoi(doiFromIdentifier || this.cleanHtmlText(this.firstString(node['doi']) || ''));

    const rawUrl = this.cleanHtmlText(this.firstString(node['url']) || this.firstString(node['sameAs']));
    const url = rawUrl || (doi ? `https://doi.org/${doi}` : '');

    return {
      title,
      venue: venue || undefined,
      year: year || undefined,
      doi: doi || undefined,
      url: url || undefined,
      source
    };
  }

  private extractDoiFromIdentifier(identifier: CvJsonValue | undefined): string {
    if (!identifier) return '';
    if (typeof identifier === 'string') {
      return this.normalizeDoi(identifier);
    }
    if (Array.isArray(identifier)) {
      for (const item of identifier) {
        const candidate = this.extractDoiFromIdentifier(item);
        if (candidate) return candidate;
      }
      return '';
    }
    if (typeof identifier === 'object') {
      const record = identifier as CvJsonRecord;
      const propertyId = this.trimOrEmpty(this.firstString(record['propertyID']) || '').toLowerCase();
      const value =
        this.trimOrEmpty(this.firstString(record['value']) || this.firstString(record['name']) || this.firstString(record['url']) || '');
      if (propertyId.includes('doi')) {
        return this.normalizeDoi(value);
      }
      return this.normalizeDoi(value);
    }
    return '';
  }

  private extractResearchGateLinkPublications(
    html: string,
    segment: 'publication' | 'project',
    baseUrl: string
  ): CvPublicationInputDto[] {
    const matcher = new RegExp(
      `<a[^>]*href=["']((?:https?:\\/\\/(?:www\\.)?researchgate\\.net)?\\/${segment}\\/[^"']+)["'][^>]*>([\\s\\S]*?)<\\/a>`,
      'gi'
    );
    const output: CvPublicationInputDto[] = [];
    let match: RegExpExecArray | null = null;

    while ((match = matcher.exec(html)) !== null) {
      const href = this.trimOrEmpty(match[1] || '');
      const title = this.cleanHtmlText(match[2] || '');
      if (!href || !title || title.length < 4) continue;
      output.push({
        title,
        venue: segment === 'project' ? 'Project' : undefined,
        url: this.resolveMaybeRelativeUrl(href, baseUrl),
        source: 'rg'
      });
    }

    return output;
  }

  private resolveMaybeRelativeUrl(pathOrUrl: string, baseUrl: string): string {
    const value = this.trimOrEmpty(pathOrUrl);
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    try {
      return new URL(value, baseUrl).toString();
    } catch (_error) {
      return value;
    }
  }

  private extractLinkedinNameFromTitle(value: string): string {
    const cleaned = this
      .cleanHtmlText(value)
      .replace(/\|\s*linkedin.*$/i, '')
      .replace(/-\s*linkedin.*$/i, '')
      .trim();
    if (!cleaned) return '';
    const candidate = this.trimOrEmpty(cleaned.split(/\s+-\s+|\|/)[0] || cleaned);
    if (!candidate || /linkedin/i.test(candidate)) return '';
    if (this.isGenericSocialPageLabel(candidate)) return '';
    return candidate;
  }

  private extractResearchGateNameFromTitle(value: string): string {
    const cleaned = this
      .cleanHtmlText(value)
      .replace(/\|\s*researchgate.*$/i, '')
      .replace(/-\s*researchgate.*$/i, '')
      .trim();
    if (!cleaned) return '';
    const candidate = this.trimOrEmpty(cleaned.split(/\s+-\s+|\|/)[0] || cleaned);
    if (!candidate || /researchgate/i.test(candidate)) return '';
    if (this.isGenericSocialPageLabel(candidate)) return '';
    return candidate;
  }

  private extractLinkedinHeadlineFromTitle(value: string): string {
    const cleaned = this
      .cleanHtmlText(value)
      .replace(/\|\s*linkedin.*$/i, '')
      .replace(/-\s*linkedin.*$/i, '')
      .trim();
    const parts = cleaned.split(/\s+-\s+/).map((item) => this.trimOrEmpty(item)).filter(Boolean);
    if (parts.length <= 1) return '';
    return parts.slice(1).join(' - ');
  }

  private extractLinkedinHeadlineFromDescription(value: string): string {
    const cleaned = this.cleanHtmlText(value);
    if (!cleaned) return '';
    const lowered = cleaned.toLowerCase();
    if (
      lowered.includes('million+ members') ||
      lowered.includes('manage your professional identity') ||
      lowered.includes('build and engage with your professional network') ||
      lowered.includes('access knowledge, insights and opportunities') ||
      lowered.includes('plus de 750 millions de membres') ||
      lowered.includes('gerez votre image professionnelle') ||
      lowered.includes('constituez votre reseau professionnel') ||
      lowered.includes('temporarily unavailable')
    ) {
      return '';
    }
    const atMatch = cleaned.match(/^(.+?)\s+at\s+(.+)$/i);
    if (atMatch) return this.trimOrEmpty(atMatch[1]);
    return cleaned.length > 140 ? `${cleaned.slice(0, 137)}...` : cleaned;
  }

  private isLikelyPersonFullName(value: string): boolean {
    const cleaned = this.cleanHtmlText(value || '')
      .replace(/\|.*$/, '')
      .trim();
    if (!cleaned) return false;
    if (this.isGenericSocialPageLabel(cleaned)) return false;
    const tokens = cleaned
      .split(/\s+/)
      .map((token) => token.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'.-]/g, '').trim())
      .filter((token) => token.length >= 2);
    if (tokens.length < 2) return false;
    return tokens.every((token) => !this.isReservedProfileToken(token));
  }

  private isGenericSocialPageLabel(value: string): boolean {
    const label = this.normalizeLoose(this.cleanHtmlText(value || ''));
    if (!label) return true;
    return [
      'sign up',
      "s'inscrire",
      'sinscrire',
      'inscription',
      'log in',
      'login',
      'connexion',
      'se connecter',
      'join linkedin',
      'linkedin',
      'researchgate',
      'temporarily unavailable',
      'service unavailable',
      'access denied',
      'home',
      'feed'
    ].map((item) => this.normalizeLoose(item)).includes(label);
  }

  private isLikelyLinkedinAuthWall(title: string, description: string, html: string): boolean {
    const titleNorm = this.normalizeLoose(title || '');
    const descNorm = this.normalizeLoose(description || '');
    const textNorm = this.normalizeLoose(this.cleanHtmlText(html || ''));
    if (titleNorm.includes('sign up') || titleNorm.includes('sinscrire')) return true;
    if (titleNorm.includes('linkedin') && titleNorm.includes('join')) return true;
    if (descNorm.includes('750 million') || descNorm.includes('plus de 750 millions')) return true;
    if (textNorm.includes('auth wall desktop profile')) return true;
    if (textNorm.includes('join linkedin') || textNorm.includes('already on linkedin')) return true;
    if (textNorm.includes('acceptez') && textNorm.includes('cookies') && textNorm.includes('join linkedin')) return true;
    return false;
  }

  private isLikelyResearchGateBlockedPage(title: string, html: string): boolean {
    const titleNorm = this.normalizeLoose(title || '');
    const textNorm = this.normalizeLoose(this.cleanHtmlText(html || ''));
    if (titleNorm.includes('temporarily unavailable')) return true;
    if (textNorm.includes('access denied') && textNorm.includes('error reference number 1020')) return true;
    if (textNorm.includes('you do not have access to www researchgate net')) return true;
    return false;
  }

  private assertLinkedinOauthConfigured(): void {
    if (!appConfig.linkedinClientId || !appConfig.linkedinClientSecret || !appConfig.linkedinRedirectUri) {
      throw new BadRequestException('linkedin_oauth_not_configured');
    }
  }

  private createLinkedinOauthState(ownerId: string): { state: string; codeVerifier: string } {
    const codeVerifier = this.createPkceVerifier();
    const payload = `${ownerId}:${Date.now()}:${randomBytes(6).toString('hex')}`;
    const signature = createHmac('sha256', appConfig.sessionSecret).update(payload).digest('hex');
    const state = Buffer.from(`${payload}.${signature}`).toString('base64url');
    return { state, codeVerifier };
  }

  private async consumeLinkedinOauthState(state: string): Promise<LinkedinOauthFlowState> {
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
    const flow = await this.stateStore.consumeJson<LinkedinOauthFlowState>(this.linkedinOauthStateKey(state));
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

  private linkedinOauthStateKey(state: string): string {
    return `${this.linkedinOauthStatePrefix}${state}`;
  }

  private createPkceVerifier(): string {
    return randomBytes(64).toString('base64url');
  }

  private createPkceChallenge(verifier: string): string {
    return createHash('sha256').update(verifier).digest('base64url');
  }

  private async exchangeLinkedinCodeForToken(
    code: string,
    codeVerifier: string
  ): Promise<{ accessToken: string; scope?: string }> {
    const body = new URLSearchParams();
    body.set('grant_type', 'authorization_code');
    body.set('code', code);
    body.set('redirect_uri', appConfig.linkedinRedirectUri);
    body.set('client_id', appConfig.linkedinClientId);
    body.set('client_secret', appConfig.linkedinClientSecret);
    if (appConfig.oauthPkceRequired) {
      body.set('code_verifier', codeVerifier);
    }

    const response = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const raw = await response.text();
    if (!response.ok) {
      this.logger.warn(`LinkedIn token exchange failed status=${response.status}`);
      throw new BadRequestException('LinkedIn token exchange failed');
    }

    let parsed: CvJsonRecord = {};
    try {
      parsed = JSON.parse(raw || '{}') as CvJsonRecord;
    } catch (_error) {
      parsed = {};
    }
    const accessToken = this.trimOrEmpty(String(parsed['access_token'] || ''));
    if (!accessToken) {
      throw new BadRequestException('LinkedIn token exchange returned no access_token');
    }

    return {
      accessToken,
      scope: this.trimOrEmpty(String(parsed['scope'] || '')) || undefined
    };
  }

  private async fetchLinkedinOauthProfile(accessToken: string): Promise<{
    fullName?: string;
    headline?: string;
    email?: string;
    linkedinUrl?: string;
  }> {
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      'User-Agent': 'GG-Project-CV'
    };

    const output: { fullName?: string; headline?: string; email?: string; linkedinUrl?: string } = {};

    try {
      const response = await fetch('https://api.linkedin.com/v2/userinfo', { method: 'GET', headers });
      if (response.ok) {
        const json = (await response.json()) as CvJsonRecord;
        const name = this.trimOrEmpty(String(json['name'] || ''));
        const given = this.trimOrEmpty(String(json['given_name'] || ''));
        const family = this.trimOrEmpty(String(json['family_name'] || ''));
        const composed = [given, family].filter(Boolean).join(' ').trim();
        const email = this.trimOrEmpty(String(json['email'] || ''));
        output.fullName = name || composed || output.fullName;
        if (email && this.isLikelyEmailAddress(email)) {
          output.email = email;
        }
      }
    } catch (_error) {
      // userinfo can fail if scope is limited; keep going with /v2/me fallback
    }

    try {
      const response = await fetch(
        'https://api.linkedin.com/v2/me?projection=(id,localizedFirstName,localizedLastName,vanityName,localizedHeadline,headline)',
        { method: 'GET', headers }
      );
      if (response.ok) {
        const json = (await response.json()) as CvJsonRecord;
        const first = this.trimOrEmpty(String(json['localizedFirstName'] || ''));
        const last = this.trimOrEmpty(String(json['localizedLastName'] || ''));
        const composed = [first, last].filter(Boolean).join(' ').trim();
        if (!output.fullName && composed) {
          output.fullName = composed;
        }

        const localizedHeadline = this.trimOrEmpty(String(json['localizedHeadline'] || ''));
        if (localizedHeadline) {
          output.headline = localizedHeadline;
        }

        const vanityName = this.trimOrEmpty(String(json['vanityName'] || ''));
        const linkedinUrl = this.buildLinkedinProfileUrl(vanityName);
        if (linkedinUrl) {
          output.linkedinUrl = linkedinUrl;
        }
      }
    } catch (_error) {
      // best effort only
    }

    return output;
  }

  private buildLinkedinProfileUrl(vanityName: string): string {
    if (vanityName) {
      return `https://www.linkedin.com/in/${encodeURIComponent(vanityName)}`;
    }
    return '';
  }

  private isLikelyEmailAddress(value: string): boolean {
    const email = this.trimOrEmpty(value || '');
    if (!email) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(email);
  }

  private extractAffiliationFromText(value: string): string {
    const cleaned = this.cleanHtmlText(value);
    if (!cleaned) return '';
    const atMatch = cleaned.match(/\bat\s+([^.,;|]+)/i);
    if (atMatch?.[1]) {
      return this.trimOrEmpty(atMatch[1]);
    }
    const pipeParts = cleaned.split("|").map((item) => this.trimOrEmpty(item)).filter(Boolean);
    if (pipeParts.length >= 2) {
      return pipeParts[1];
    }
    return '';
  }

  private cleanHtmlText(value: string): string {
    const text = this.decodeHtmlEntities(this.stripHtmlTags(String(value || '')));
    return text
      .replace(/\r/g, '\n')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  private stripHtmlTags(value: string): string {
    return String(value || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<[^>]+>/g, ' ');
  }

  private decodeHtmlEntities(value: string): string {
    return String(value || '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&#(\d+);/g, (_all, code) => String.fromCharCode(Number(code) || 32))
      .replace(/&#x([0-9a-f]+);/gi, (_all, hex) => String.fromCharCode(parseInt(hex, 16) || 32));
  }

  private escapeRegex(value: string): string {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private getZipLib(): ZipLib {
    try {
      return require('fflate') as ZipLib;
    } catch (_error) {
      throw new InternalServerErrorException('ZIP parsing dependency is unavailable on this server');
    }
  }

  private splitDescriptionAndBullets(raw: string): { description: string; bullets: string[] } {
    const lines = String(raw || '')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((line) => this.trimOrEmpty(line))
      .filter(Boolean);
    const bullets: string[] = [];
    const descriptionLines: string[] = [];
    for (const line of lines) {
      if (/^[-*•]\s+/.test(line)) {
        bullets.push(line.replace(/^[-*•]\s+/, '').trim());
      } else {
        descriptionLines.push(line);
      }
    }
    return {
      description: descriptionLines.join(' ').trim(),
      bullets
    };
  }

  private pickSkills(values: string[], keywords: string[]): string[] {
    const lowerKeywords = keywords.map((item) => item.toLowerCase());
    return values.filter((value) => {
      const candidate = value.toLowerCase();
      return lowerKeywords.some((keyword) => candidate.includes(keyword));
    });
  }

  private inferLogoKey(value: string): string | undefined {
    const normalized = this.key(value);
    if (!normalized) return undefined;
    if (normalized.includes('universite cote d azur') || normalized.includes('universite d azur')) return 'uca';
    if (normalized.includes('observatoire cote d azur') || normalized.includes('oca')) return 'oca';
    if (normalized.includes('cnrs')) return 'cnrs';
    if (normalized.includes('research') || normalized.includes('r d')) return 'rnd';
    return undefined;
  }

  private resolveLogoFromKey(key?: string): string {
    const normalized = this.trimOrEmpty(key || '').toLowerCase();
    if (!normalized) return '';
    return `/assets/logos/${normalized}.svg`;
  }

  private extractOrcidId(raw?: string): string {
    const candidate = this.trimOrEmpty(raw || '');
    if (!candidate) return '';
    const cleaned = candidate.replace(/^https?:\/\/orcid\.org\//i, '').trim().toUpperCase();
    const match = cleaned.match(/^\d{4}-\d{4}-\d{4}-[\dX]{4}$/);
    return match?.[0] || '';
  }

  private resolveHalLink(orcidOrUrl: string, fullName: string): string {
    const configured = this.trimOrEmpty(appConfig.cvHalUrl || '');
    if (configured) return configured;
    const orcid = this.extractOrcidId(orcidOrUrl);
    if (orcid) {
      return `https://hal.science/search/index/?q=${encodeURIComponent(orcid)}`;
    }
    if (this.trimOrEmpty(fullName)) {
      return `https://hal.science/search/index/?q=${encodeURIComponent(fullName)}`;
    }
    return '';
  }

  private getCached<T>(store: Map<string, CachedEntry<T>>, key: string): CachedEntry<T> | null {
    const cached = store.get(key);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
      store.delete(key);
      return null;
    }
    return cached;
  }

  private parseOrcidDate(value?: OrcidDate): string {
    const year = value?.year?.value?.trim();
    const month = value?.month?.value?.trim();
    const day = value?.day?.value?.trim();
    if (!year) return '';
    if (!month) return year;
    const paddedMonth = month.padStart(2, '0');
    if (!day) return `${year}-${paddedMonth}`;
    return `${year}-${paddedMonth}-${day.padStart(2, '0')}`;
  }

  private normalizeDoi(raw: string): string {
    return raw
      .trim()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
      .toLowerCase();
  }

  private async purgeSourceCollections(
    userId: string,
    source: CvDataSource,
    scopes: {
      experiences?: boolean;
      education?: boolean;
      publications?: boolean;
      skills?: boolean;
    }
  ): Promise<void> {
    const ownerId = new Types.ObjectId(userId);
    const tasks: Array<Promise<void>> = [];
    if (scopes.experiences) {
      tasks.push(this.cvExperienceModel.deleteMany({ userId: ownerId, source }).exec().then(() => undefined));
    }
    if (scopes.education) {
      tasks.push(this.cvEducationModel.deleteMany({ userId: ownerId, source }).exec().then(() => undefined));
    }
    if (scopes.publications) {
      tasks.push(this.cvPublicationModel.deleteMany({ userId: ownerId, source }).exec().then(() => undefined));
    }
    if (scopes.skills) {
      tasks.push(this.cvSkillModel.deleteMany({ userId: ownerId, source }).exec().then(() => undefined));
    }
    if (tasks.length) {
      await Promise.all(tasks);
    }
  }

  private async replaceExperiences(userId: string, items: CvExperienceInputDto[]): Promise<void> {
    const ownerId = new Types.ObjectId(userId);
    await this.cvExperienceModel.deleteMany({ userId: ownerId }).exec();
    if (!items.length) return;

    const docs = items
      .map((item) => ({
        userId: ownerId,
        title: this.trimOrEmpty(item.title),
        organization: this.trimOrEmpty(item.organization || ''),
        startDate: this.trimOrEmpty(item.startDate || ''),
        endDate: this.trimOrEmpty(item.endDate || ''),
        description: this.trimOrEmpty(item.description || ''),
        logoUrl: this.trimOrEmpty(item.logoUrl || ''),
        source: item.source || 'manual',
        hidden: Boolean(item.hidden)
      }))
      .filter((item) => item.title);

    if (docs.length) {
      await this.cvExperienceModel.insertMany(docs);
    }
  }

  private async replaceEducation(userId: string, items: CvEducationInputDto[]): Promise<void> {
    const ownerId = new Types.ObjectId(userId);
    await this.cvEducationModel.deleteMany({ userId: ownerId }).exec();
    if (!items.length) return;

    const docs = items
      .map((item) => ({
        userId: ownerId,
        degree: this.trimOrEmpty(item.degree),
        institution: this.trimOrEmpty(item.institution || ''),
        year: this.trimOrEmpty(item.year || ''),
        logoUrl: this.trimOrEmpty(item.logoUrl || ''),
        source: item.source || 'manual',
        hidden: Boolean(item.hidden)
      }))
      .filter((item) => item.degree);

    if (docs.length) {
      await this.cvEducationModel.insertMany(docs);
    }
  }

  private async replacePublications(userId: string, items: CvPublicationInputDto[]): Promise<void> {
    const ownerId = new Types.ObjectId(userId);
    await this.cvPublicationModel.deleteMany({ userId: ownerId }).exec();
    if (!items.length) return;

    const docs = items
      .map((item) => ({
        userId: ownerId,
        title: this.trimOrEmpty(item.title),
        venue: this.trimOrEmpty(item.venue || ''),
        year: this.trimOrEmpty(item.year || ''),
        doi: this.normalizeDoi(item.doi || ''),
        url: this.trimOrEmpty(item.url || ''),
        source: item.source || 'manual',
        hidden: Boolean(item.hidden)
      }))
      .filter((item) => item.title);

    if (docs.length) {
      await this.cvPublicationModel.insertMany(docs);
    }
  }

  private async replaceSkills(userId: string, items: CvSkillInputDto[]): Promise<void> {
    const ownerId = new Types.ObjectId(userId);
    await this.cvSkillModel.deleteMany({ userId: ownerId }).exec();
    if (!items.length) return;

    const docs = items
      .map((item) => ({
        userId: ownerId,
        name: this.trimOrEmpty(item.name),
        level: this.trimOrEmpty(item.level || ''),
        source: item.source || 'manual',
        hidden: Boolean(item.hidden)
      }))
      .filter((item) => item.name);

    if (docs.length) {
      await this.cvSkillModel.insertMany(docs);
    }
  }

  private async mergeExperiences(userId: string, items: CvExperienceInputDto[], source: CvDataSource): Promise<void> {
    if (!items.length) return;
    const ownerId = new Types.ObjectId(userId);
    const existing = await this.cvExperienceModel.find({ userId: ownerId }).exec();
    const byKey = new Map(
      existing.map((item) => [this.experienceKey(item.title, item.organization, item.startDate || '', item.endDate || ''), item])
    );

    for (const item of items) {
      const normalized = {
        title: this.trimOrEmpty(item.title),
        organization: this.trimOrEmpty(item.organization || ''),
        startDate: this.trimOrEmpty(item.startDate || ''),
        endDate: this.trimOrEmpty(item.endDate || ''),
        description: this.trimOrEmpty(item.description || ''),
        logoUrl: this.trimOrEmpty(item.logoUrl || '')
      };
      if (!normalized.title) continue;

      const key = this.experienceKey(normalized.title, normalized.organization, normalized.startDate, normalized.endDate);
      const current = byKey.get(key);

      if (!current) {
        const created = await this.cvExperienceModel.create({
          userId: ownerId,
          ...normalized,
          source,
          hidden: false
        });
        byKey.set(key, created);
        continue;
      }

      if (this.canOverride(source, current.source)) {
        current.title = normalized.title || current.title;
        current.organization = normalized.organization || current.organization;
        current.startDate = normalized.startDate || current.startDate;
        current.endDate = normalized.endDate || current.endDate;
        current.description = normalized.description || current.description;
        current.logoUrl = normalized.logoUrl || current.logoUrl;
        current.source = source;
        await current.save();
      }
    }
  }

  private async mergeEducation(userId: string, items: CvEducationInputDto[], source: CvDataSource): Promise<void> {
    if (!items.length) return;
    const ownerId = new Types.ObjectId(userId);
    const existing = await this.cvEducationModel.find({ userId: ownerId }).exec();
    const byKey = new Map(
      existing.map((item) => [this.educationKey(item.degree, item.institution || '', item.year || ''), item])
    );

    for (const item of items) {
      const normalized = {
        degree: this.trimOrEmpty(item.degree),
        institution: this.trimOrEmpty(item.institution || ''),
        year: this.trimOrEmpty(item.year || ''),
        logoUrl: this.trimOrEmpty(item.logoUrl || '')
      };
      if (!normalized.degree) continue;

      const key = this.educationKey(normalized.degree, normalized.institution, normalized.year);
      const current = byKey.get(key);

      if (!current) {
        const created = await this.cvEducationModel.create({
          userId: ownerId,
          ...normalized,
          source,
          hidden: false
        });
        byKey.set(key, created);
        continue;
      }

      if (this.canOverride(source, current.source)) {
        current.degree = normalized.degree || current.degree;
        current.institution = normalized.institution || current.institution;
        current.year = normalized.year || current.year;
        current.logoUrl = normalized.logoUrl || current.logoUrl;
        current.source = source;
        await current.save();
      }
    }
  }

  private async mergePublications(userId: string, items: CvPublicationInputDto[], source: CvDataSource): Promise<void> {
    if (!items.length) return;
    const ownerId = new Types.ObjectId(userId);
    const existing = await this.cvPublicationModel.find({ userId: ownerId }).exec();
    const byKey = new Map(existing.map((item) => [this.publicationKey(item.title, item.venue || '', item.year || '', item.doi || ''), item]));

    for (const item of items) {
      const normalized = {
        title: this.trimOrEmpty(item.title),
        venue: this.trimOrEmpty(item.venue || ''),
        year: this.trimOrEmpty(item.year || ''),
        doi: this.normalizeDoi(item.doi || ''),
        url: this.trimOrEmpty(item.url || '')
      };
      if (!normalized.title) continue;

      const key = this.publicationKey(normalized.title, normalized.venue, normalized.year, normalized.doi);
      const current = byKey.get(key);

      if (!current) {
        const created = await this.cvPublicationModel.create({
          userId: ownerId,
          ...normalized,
          source,
          hidden: false
        });
        byKey.set(key, created);
        continue;
      }

      if (this.canOverride(source, current.source)) {
        current.title = normalized.title || current.title;
        current.venue = normalized.venue || current.venue;
        current.year = normalized.year || current.year;
        current.doi = normalized.doi || current.doi;
        current.url = normalized.url || current.url;
        current.source = source;
        await current.save();
      }
    }
  }

  private async mergeSkills(userId: string, items: CvSkillInputDto[], source: CvDataSource): Promise<void> {
    if (!items.length) return;
    const ownerId = new Types.ObjectId(userId);
    const existing = await this.cvSkillModel.find({ userId: ownerId }).exec();
    const byKey = new Map(existing.map((item) => [this.skillKey(item.name), item]));

    for (const item of items) {
      const normalized = {
        name: this.trimOrEmpty(item.name),
        level: this.trimOrEmpty(item.level || '')
      };
      if (!normalized.name) continue;

      const key = this.skillKey(normalized.name);
      const current = byKey.get(key);

      if (!current) {
        const created = await this.cvSkillModel.create({
          userId: ownerId,
          ...normalized,
          source,
          hidden: false
        });
        byKey.set(key, created);
        continue;
      }

      if (this.canOverride(source, current.source)) {
        current.name = normalized.name || current.name;
        current.level = normalized.level || current.level;
        current.source = source;
        await current.save();
      }
    }
  }

  private canOverride(incoming: CvDataSource, current: CvDataSource): boolean {
    return SOURCE_PRIORITY[incoming] <= SOURCE_PRIORITY[current];
  }

  private experienceKey(title: string, organization: string, startDate: string, endDate: string): string {
    return [title, organization, startDate, endDate].map((v) => this.key(v)).join('|');
  }

  private educationKey(degree: string, institution: string, year: string): string {
    return [degree, institution, year].map((v) => this.key(v)).join('|');
  }

  private publicationKey(title: string, venue: string, year: string, doi: string): string {
    const normalizedDoi = this.normalizeDoi(doi);
    if (normalizedDoi) {
      return `doi:${normalizedDoi}`;
    }
    return [title, venue, year].map((v) => this.key(v)).join('|');
  }

  private skillKey(name: string): string {
    return this.key(name);
  }

  private key(value: string): string {
    return value.trim().toLowerCase();
  }

  private isConfiguredOptionalValue(value: string): boolean {
    const normalized = this.trimOrEmpty(value).toLowerCase();
    return Boolean(normalized) && !['not_configured', 'not-configured', 'disabled', 'none', 'n/a', 'na'].includes(normalized);
  }

  private trimOrEmpty(value?: string): string {
    return (value || '').trim();
  }

  private resolveExternalLinks(): CvExternalLinks {
    const orcidId = this.safeNormalizeOrcidId(appConfig.cvOrcidId || '');
    const configuredGithubUrl = this.trimOrEmpty(appConfig.cvGithubUrl || appConfig.contactPublicGithub || '');
    const githubUsername = this.trimOrEmpty(appConfig.cvGithubUsername || '');
    const linkedinUrl = this.trimOrEmpty(appConfig.cvLinkedinUrl || appConfig.contactPublicLinkedin || '');
    const researchGateUrl = this.trimOrEmpty(appConfig.cvResearchGateUrl || '');
    const halUrl = this.trimOrEmpty(appConfig.cvHalUrl || '');
    const thesesUrl = this.trimOrEmpty(appConfig.cvThesesUrl || '');
    const wikidataUrl = this.trimOrEmpty(appConfig.cvWikidataUrl || (appConfig.cvWikidataId ? `https://www.wikidata.org/wiki/${appConfig.cvWikidataId}` : ''));
    const universityProfileUrl = this.trimOrEmpty(appConfig.cvUniversityProfileUrl || '');
    const lisaThesisUrl = this.trimOrEmpty(appConfig.cvLisaThesisUrl || '');
    const nasaAdsUrl = this.trimOrEmpty(appConfig.cvNasaAdsUrl || '');
    const inspireHepUrl = this.trimOrEmpty(appConfig.cvInspireHepUrl || '');
    const googleScholarUrl = this.trimOrEmpty(appConfig.cvGoogleScholarUrl || '');
    const arxivUrl = this.trimOrEmpty(appConfig.cvArxivUrl || '');
    return {
      linkedinUrl: linkedinUrl || undefined,
      researchGateUrl: researchGateUrl || undefined,
      orcidUrl: orcidId ? `https://orcid.org/${orcidId}` : (this.trimOrEmpty(appConfig.cvOrcidUrl || '') || undefined),
      githubUrl: configuredGithubUrl || (githubUsername ? `https://github.com/${githubUsername}` : undefined),
      halUrl: halUrl || undefined,
      thesesUrl: thesesUrl || undefined,
      wikidataUrl: wikidataUrl || undefined,
      universityProfileUrl: universityProfileUrl || undefined,
      lisaThesisUrl: lisaThesisUrl || undefined,
      nasaAdsUrl: nasaAdsUrl || undefined,
      inspireHepUrl: inspireHepUrl || undefined,
      googleScholarUrl: googleScholarUrl || undefined,
      arxivUrl: arxivUrl || undefined
    };
  }

  private resolveCvAuthorName(): string {
    const fullName = this.trimOrEmpty(appConfig.cvAuthorFullName || '');
    if (fullName) return fullName;
    const first = this.trimOrEmpty(appConfig.cvAuthorFirstName || '');
    const last = this.trimOrEmpty(appConfig.cvAuthorLastName || '');
    return [first, last].filter(Boolean).join(' ').trim();
  }

  private async resolveCvAuthorNameForPublic(): Promise<string> {
    const publicProfile = await this.cvProfileModel
      .findOne({ isPublic: true, fullName: { $ne: '' } })
      .sort({ updatedAt: -1, createdAt: -1 })
      .select({ fullName: 1 })
      .exec();

    const publicName = this.trimOrEmpty(publicProfile?.fullName || '');
    if (publicName) {
      return publicName;
    }

    return this.resolveCvAuthorName();
  }

  private firstString(value: CvJsonValue | undefined): string {
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        const candidate = this.firstString(item);
        if (candidate) return candidate;
      }
    }
    return '';
  }

  private stringList(value: CvJsonValue | undefined): string[] {
    if (Array.isArray(value)) {
      return value.map((item) => this.firstString(item)).filter(Boolean);
    }
    const item = this.firstString(value);
    return item ? [item] : [];
  }

  private extractTheses(payload: ThesesPayload): PublicCvThesisItem[] {
    const candidates = [
      payload?.theses,
      payload?.items,
      payload?.results,
      payload?.response?.docs
    ];
    let entries: CvJsonRecord[] = [];
    for (const candidate of candidates) {
      if (Array.isArray(candidate) && candidate.length) {
        entries = candidate
          .filter((item): item is CvJsonRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
        break;
      }
    }
    if (!entries.length) return [];

    return entries
      .map((item) => {
        const title =
          this.firstString(item?.title) ||
          this.firstString(item?.titre) ||
          this.firstString(item?.titrePrincipal) ||
          this.firstString(item?.label);
        if (!title) return null;

        const year =
          this.firstString(item?.year) ||
          this.firstString(item?.dateSoutenance) ||
          this.firstString(item?.soutenanceAnnee);
        const institution =
          this.firstString(item?.institution) ||
          this.firstString(item?.etablissement) ||
          this.firstString(item?.etabSoutenance) ||
          this.firstString(item?.etabSoutenanceN);
        const supervisor =
          this.firstString(item?.supervisor) ||
          this.firstString(item?.directeur) ||
          this.firstString(item?.directeurThese) ||
          this.firstString(item?.directeurs);
        const abstract =
          this.firstString(item?.abstract) ||
          this.firstString(item?.resume) ||
          this.firstString(item?.resumeFr);
        const shortenedAbstract = abstract.length > 420 ? `${abstract.slice(0, 417).trim()}...` : abstract;
        const url =
          this.firstString(item?.url) ||
          this.firstString(item?.link) ||
          this.firstString(item?.theseUrl) ||
          this.firstString(item?.idref);

        const normalizedYear = year ? (year.match(/\d{4}/)?.[0] || year) : '';
        return {
          title,
          year: normalizedYear || undefined,
          institution: institution || undefined,
          supervisor: supervisor || undefined,
          abstract: shortenedAbstract || undefined,
          url: url || undefined
        } as PublicCvThesisItem;
      })
      .filter((item): item is PublicCvThesisItem => Boolean(item));
  }

  private applyProfileField(
    profile: CvProfileDocument,
    field: 'fullName' | 'headline' | 'affiliation' | 'bio',
    value: string | undefined,
    source: CvDataSource,
    forceOverride = false
  ) {
    const next = this.trimOrEmpty(value || '');
    if (!next) return;

    const currentSource = profile.fieldSources?.[field] || 'manual';
    const currentValue = this.trimOrEmpty((profile[field] as string) || '');

    if (forceOverride || !currentValue || this.canOverride(source, currentSource)) {
      if (field === 'fullName') profile.fullName = next;
      if (field === 'headline') profile.headline = next;
      if (field === 'affiliation') profile.affiliation = next;
      if (field === 'bio') profile.bio = next;
      profile.fieldSources[field] = source;
    }
  }

  private async toDto(profile: CvProfileDocument, isPublic: boolean): Promise<CvLegacyDto> {
    const userId = profile.userId.toString();
    const sectionsVisibility = {
      about: profile.sectionsVisibility?.about !== false,
      experience: profile.sectionsVisibility?.experience !== false,
      publications: profile.sectionsVisibility?.publications !== false,
      education: profile.sectionsVisibility?.education !== false,
      skills: profile.sectionsVisibility?.skills !== false,
      contact: profile.sectionsVisibility?.contact === true
    };
    const sourceSettings = {
      orcid: profile.sourceSettings?.orcid !== false,
      linkedin: profile.sourceSettings?.linkedin === true,
      researchgate: profile.sourceSettings?.researchgate === true
    };

    const [experiences, education, publications, skills, owner] = await Promise.all([
      this.cvExperienceModel.find({ userId: profile.userId, ...(isPublic ? { hidden: { $ne: true } } : {}) }).sort({ startDate: -1, createdAt: -1 }).exec(),
      this.cvEducationModel.find({ userId: profile.userId, ...(isPublic ? { hidden: { $ne: true } } : {}) }).sort({ year: -1, createdAt: -1 }).exec(),
      this.cvPublicationModel.find({ userId: profile.userId, ...(isPublic ? { hidden: { $ne: true } } : {}) }).sort({ year: -1, createdAt: -1 }).exec(),
      this.cvSkillModel.find({ userId: profile.userId, ...(isPublic ? { hidden: { $ne: true } } : {}) }).sort({ createdAt: -1 }).exec(),
      this.usersService.findById(userId)
    ]);

    const isContactVisible = !isPublic || sectionsVisibility.contact;
    const ownerLinks = this.usersService.buildPublicProfileLinks(owner);
    const configuredExternalLinks = this.resolveExternalLinks();
    const resolvedOrcidId = profile.links?.orcidId || undefined;
    const resolvedOrcidUrl = profile.links?.orcidUrl || (resolvedOrcidId ? `https://orcid.org/${resolvedOrcidId}` : undefined);
    const resolvedLinkedin =
      this.trimOrEmpty(configuredExternalLinks.linkedinUrl || '') || profile.links?.linkedinUrl || this.trimOrEmpty(ownerLinks.linkedin || '');
    const resolvedResearchGate =
      this.trimOrEmpty(configuredExternalLinks.researchGateUrl || '') ||
      profile.links?.researchGateUrl ||
      this.trimOrEmpty(ownerLinks.researchGate || '');
    const resolvedGithub =
      this.trimOrEmpty(configuredExternalLinks.githubUrl || '') || profile.links?.githubUrl || this.trimOrEmpty(ownerLinks.github || '');
    const helperPhotoUrl = this.trimOrEmpty(this.readStoredHelperProfile(profile)?.identity?.photoUrl || '');
    const resolvedProfileImageUrl = helperPhotoUrl || this.trimOrEmpty(owner.avatarUrl || '') || undefined;
    const resolvedPdfUrl = isPublic ? (this.trimOrEmpty(appConfig.cvPdfPath || '') || undefined) : undefined;
    const resolvedSubtitle = this.trimOrEmpty(profile.headline || '');
    const resolvedLocation = this.trimOrEmpty(profile.affiliation || '');
    const resolvedContactSummary = this.trimOrEmpty(profile.bio || '');

    const dto: CvLegacyDto = {
      id: profile._id.toString(),
      ownerId: userId,
      slug: profile.slug,
      isPublic: profile.isPublic,
      fullName: profile.fullName,
      subtitle: resolvedSubtitle || undefined,
      profileImageUrl: resolvedProfileImageUrl,
      headline: profile.headline || undefined,
      location: resolvedLocation || undefined,
      affiliation: profile.affiliation || undefined,
      bio: profile.bio || undefined,
      language: this.normalizeLanguage(profile.language || PUBLIC_CV_DEFAULT_LANGUAGE),
      pdfUrl: resolvedPdfUrl,
      links: {
        orcidId: resolvedOrcidId,
        orcidUrl: resolvedOrcidUrl,
        linkedinUrl: resolvedLinkedin || undefined,
        researchGateUrl: resolvedResearchGate || undefined,
        githubUrl: resolvedGithub || undefined,
        email: isContactVisible ? profile.links?.email || undefined : undefined
      },
      contactSummary: isContactVisible
        ? resolvedContactSummary || profile.links?.email || undefined
        : undefined,
      sourceSettings,
      sectionsVisibility,
      experiences: isPublic && !sectionsVisibility.experience
        ? []
        : experiences.map((item) => ({
            id: item._id.toString(),
            title: item.title,
            organization: item.organization,
            company: item.organization,
            startDate: item.startDate || undefined,
            endDate: item.endDate || undefined,
            description: item.description || undefined,
            logoUrl: item.logoUrl || undefined,
            source: item.source,
            hidden: item.hidden
          })),
      education: isPublic && !sectionsVisibility.education
        ? []
        : education.map((item) => ({
            id: item._id.toString(),
            degree: item.degree,
            institution: item.institution,
            year: item.year || undefined,
            logoUrl: item.logoUrl || undefined,
            source: item.source,
            hidden: item.hidden
          })),
      publications: isPublic && !sectionsVisibility.publications
        ? []
        : publications.map((item) => ({
            id: item._id.toString(),
            title: item.title,
            venue: item.venue || undefined,
            year: item.year || undefined,
            doi: item.doi || undefined,
            url: item.url || undefined,
            source: item.source,
            hidden: item.hidden
          })),
      skills: isPublic && !sectionsVisibility.skills
        ? []
        : skills.map((item) => ({
            id: item._id.toString(),
            name: item.name,
            level: item.level || undefined,
            source: item.source,
            hidden: item.hidden
          })),
      createdAt: profile.createdAt?.toISOString(),
      updatedAt: profile.updatedAt?.toISOString(),

      // Legacy compatibility fields
      title: profile.fullName || profile.headline || 'CV',
      summary: profile.bio || '',
      content: this.buildLegacyContent(profile, experiences, publications)
    };

    if (isPublic) {
      if (!sectionsVisibility.about) {
        dto.bio = undefined;
      }
      if (!sectionsVisibility.contact) {
        dto.links = { ...dto.links, email: undefined };
      }
    }

    return dto;
  }

  private buildLegacyContent(
    profile: CvProfileDocument,
    experiences: CvExperienceDocument[],
    publications: CvPublicationDocument[]
  ): string {
    const chunks: string[] = [];
    if (profile.bio) {
      chunks.push(profile.bio);
    }

    if (experiences.length) {
      chunks.push('Experience:');
      for (const item of experiences.slice(0, 4)) {
        const dates = [item.startDate, item.endDate].filter(Boolean).join(' - ');
        chunks.push(`- ${item.title}${item.organization ? ` | ${item.organization}` : ''}${dates ? ` | ${dates}` : ''}`);
      }
    }

    if (publications.length) {
      chunks.push('Publications:');
      for (const item of publications.slice(0, 4)) {
        chunks.push(`- ${item.title}${item.year ? ` (${item.year})` : ''}`);
      }
    }

    return chunks.join('\n');
  }
}
