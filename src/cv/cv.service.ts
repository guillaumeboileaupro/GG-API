import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { appConfig } from '../common/config';
import { UsersService } from '../users/users.service';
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

type CachedEntry<T> = {
  expiresAt: number;
  data: T;
};

@Injectable()
export class CvService {
  private readonly orcidRecordCache = new Map<string, CachedEntry<any>>();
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
    private readonly usersService: UsersService
  ) {}

  async listLegacy(userId: string): Promise<any[]> {
    const dto = await this.getMe(userId);
    return [dto];
  }

  async getMe(userId: string): Promise<any> {
    const profile = await this.ensureProfile(userId);
    return this.toDto(profile, false);
  }

  async patchMe(userId: string, payload: UpdateCvProfileDto): Promise<any> {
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

  async importOrcid(userId: string, payload: ImportOrcidDto): Promise<any> {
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

  async importLinkedin(userId: string, payload: ImportLinkedinDto): Promise<any> {
    const profile = await this.ensureProfile(userId);

    if (payload.linkedinUrl !== undefined) {
      profile.links.linkedinUrl = this.trimOrEmpty(payload.linkedinUrl);
      profile.sourceSettings.linkedin = Boolean(profile.links.linkedinUrl);
    }

    this.applyProfileField(profile, 'headline', payload.headline, 'linkedin');
    this.applyProfileField(profile, 'affiliation', payload.affiliation, 'linkedin');
    await profile.save();

    if (payload.experiences?.length) {
      await this.mergeExperiences(userId, payload.experiences, 'linkedin');
    }
    if (payload.education?.length) {
      await this.mergeEducation(userId, payload.education, 'linkedin');
    }
    if (payload.skills?.length) {
      await this.mergeSkills(userId, payload.skills, 'linkedin');
    }

    return this.getMe(userId);
  }

  async importResearchGate(userId: string, payload: ImportResearchGateDto): Promise<any> {
    const profile = await this.ensureProfile(userId);

    if (payload.researchGateUrl !== undefined) {
      profile.links.researchGateUrl = this.trimOrEmpty(payload.researchGateUrl);
      profile.sourceSettings.researchgate = Boolean(profile.links.researchGateUrl);
      await profile.save();
    }

    if (payload.publications?.length) {
      await this.mergePublications(userId, payload.publications, 'rg');
    }

    if (payload.projects?.length) {
      const projectsAsPublications = payload.projects.map((project) => ({
        ...project,
        venue: project.venue || 'Project'
      }));
      await this.mergePublications(userId, projectsAsPublications, 'rg');
    }

    return this.getMe(userId);
  }

  async refresh(userId: string): Promise<any> {
    const profile = await this.ensureProfile(userId);

    if (profile.sourceSettings.orcid && profile.links.orcidId) {
      try {
        const parsed = await this.fetchOrcidData(profile.links.orcidId);
        this.applyProfileField(profile, 'fullName', parsed.fullName, 'orcid');
        this.applyProfileField(profile, 'affiliation', parsed.affiliation, 'orcid');
        this.applyProfileField(profile, 'bio', parsed.bio, 'orcid');
        await profile.save();
        await this.mergeExperiences(userId, parsed.experiences, 'orcid');
        await this.mergeEducation(userId, parsed.education, 'orcid');
        await this.mergePublications(userId, parsed.publications, 'orcid');
      } catch (error) {
        throw new InternalServerErrorException('ORCID refresh failed');
      }
    }

    return this.getMe(userId);
  }

  async getPublicBySlug(slug: string): Promise<any> {
    const normalized = this.normalizeSlug(slug);
    const profile = await this.cvProfileModel.findOne({ slug: normalized, isPublic: true }).exec();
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
    const githubToken = this.trimOrEmpty(appConfig.githubApiToken || '');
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

      const profilePayload = (await profileResp.json()) as any;
      const reposPayload = (await reposResp.json()) as any[];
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

      const payload = (await response.json()) as any;
      const docs = Array.isArray(payload?.response?.docs) ? payload.response.docs : [];
      const publications: PublicCvHalPublication[] = docs
        .map((doc: any) => {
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
        const payload = (await response.json()) as any;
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

  private async fetchOrcidRecord(orcidId: string): Promise<any> {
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

    const payload = (await response.json()) as any;
    this.orcidRecordCache.set(orcidId, {
      expiresAt: Date.now() + ORCID_CACHE_TTL_MS,
      data: payload
    });
    return payload;
  }

  private parseOrcidProfile(
    payload: any,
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

  private parseOrcidExperiences(payload: any): CvExperienceInputDto[] {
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

  private parseOrcidEducation(payload: any): CvEducationInputDto[] {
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

  private parseOrcidPublications(payload: any): CvPublicationInputDto[] {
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

  private async parseAndEnrichOrcidWorks(payload: any): Promise<PublicOrcidWork[]> {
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

      const payload = (await response.json()) as any;
      const message = payload?.message || {};
      const metadata = {
        title: this.trimOrEmpty(Array.isArray(message?.title) ? message.title[0] || '' : ''),
        journal: this.trimOrEmpty(Array.isArray(message?.['container-title']) ? message['container-title'][0] || '' : ''),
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

  private parseCrossrefYear(message: any): string | undefined {
    const dateParts =
      message?.issued?.['date-parts']?.[0] ||
      message?.['published-print']?.['date-parts']?.[0] ||
      message?.['published-online']?.['date-parts']?.[0];
    if (!Array.isArray(dateParts) || !dateParts.length) {
      return undefined;
    }
    return String(dateParts[0]);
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
        description: this.trimOrEmpty(item.description || '')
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
        year: this.trimOrEmpty(item.year || '')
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

  private trimOrEmpty(value?: string): string {
    return (value || '').trim();
  }

  private resolveExternalLinks(): CvExternalLinks {
    const orcidId = this.safeNormalizeOrcidId(appConfig.cvOrcidId || '');
    const githubUsername = this.trimOrEmpty(appConfig.cvGithubUsername || '');
    const linkedinUrl = this.trimOrEmpty(appConfig.cvLinkedinUrl || '');
    const researchGateUrl = this.trimOrEmpty(appConfig.cvResearchGateUrl || '');
    return {
      linkedinUrl: linkedinUrl || undefined,
      researchGateUrl: researchGateUrl || undefined,
      orcidUrl: orcidId ? `https://orcid.org/${orcidId}` : undefined,
      githubUrl: githubUsername ? `https://github.com/${githubUsername}` : undefined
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
    const configuredName = this.resolveCvAuthorName();
    if (configuredName) {
      return configuredName;
    }

    const publicProfile = await this.cvProfileModel
      .findOne({ isPublic: true, fullName: { $ne: '' } })
      .sort({ updatedAt: -1, createdAt: -1 })
      .select({ fullName: 1 })
      .exec();

    return this.trimOrEmpty(publicProfile?.fullName || '');
  }

  private firstString(value: unknown): string {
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

  private stringList(value: unknown): string[] {
    if (Array.isArray(value)) {
      return value.map((item) => this.firstString(item)).filter(Boolean);
    }
    const item = this.firstString(value);
    return item ? [item] : [];
  }

  private extractTheses(payload: any): PublicCvThesisItem[] {
    const candidates = [
      payload?.theses,
      payload?.items,
      payload?.results,
      payload?.response?.docs
    ];
    let entries: any[] = [];
    for (const candidate of candidates) {
      if (Array.isArray(candidate) && candidate.length) {
        entries = candidate;
        break;
      }
    }
    if (!entries.length) return [];

    return entries
      .map((item: any) => {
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
    source: CvDataSource
  ) {
    const next = this.trimOrEmpty(value || '');
    if (!next) return;

    const currentSource = profile.fieldSources?.[field] || 'manual';
    const currentValue = this.trimOrEmpty((profile[field] as string) || '');

    if (!currentValue || this.canOverride(source, currentSource)) {
      if (field === 'fullName') profile.fullName = next;
      if (field === 'headline') profile.headline = next;
      if (field === 'affiliation') profile.affiliation = next;
      if (field === 'bio') profile.bio = next;
      profile.fieldSources[field] = source;
    }
  }

  private async toDto(profile: CvProfileDocument, isPublic: boolean): Promise<any> {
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

    const [experiences, education, publications, skills] = await Promise.all([
      this.cvExperienceModel.find({ userId: profile.userId, ...(isPublic ? { hidden: { $ne: true } } : {}) }).sort({ startDate: -1, createdAt: -1 }).exec(),
      this.cvEducationModel.find({ userId: profile.userId, ...(isPublic ? { hidden: { $ne: true } } : {}) }).sort({ year: -1, createdAt: -1 }).exec(),
      this.cvPublicationModel.find({ userId: profile.userId, ...(isPublic ? { hidden: { $ne: true } } : {}) }).sort({ year: -1, createdAt: -1 }).exec(),
      this.cvSkillModel.find({ userId: profile.userId, ...(isPublic ? { hidden: { $ne: true } } : {}) }).sort({ createdAt: -1 }).exec()
    ]);

    const isContactVisible = !isPublic || sectionsVisibility.contact;
    const fallbackOrcidId = isPublic ? this.safeNormalizeOrcidId(appConfig.cvOrcidId) : '';
    const resolvedOrcidId = profile.links?.orcidId || fallbackOrcidId || undefined;
    const resolvedOrcidUrl = profile.links?.orcidUrl || (resolvedOrcidId ? `https://orcid.org/${resolvedOrcidId}` : undefined);
    const resolvedLinkedin = profile.links?.linkedinUrl || (isPublic ? this.trimOrEmpty(appConfig.cvLinkedinUrl || '') : '');
    const resolvedResearchGate = profile.links?.researchGateUrl || (isPublic ? this.trimOrEmpty(appConfig.cvResearchGateUrl || '') : '');
    const resolvedPdfUrl = this.trimOrEmpty(appConfig.cvPdfPath || '') || undefined;
    const configuredSubtitle = isPublic ? this.trimOrEmpty(appConfig.cvSubtitle || '') : '';
    const configuredLocation = isPublic ? this.trimOrEmpty(appConfig.cvLocation || '') : '';
    const configuredContactSummary = isPublic ? this.trimOrEmpty(appConfig.cvContactSummary || '') : '';

    const dto: any = {
      id: profile._id.toString(),
      ownerId: userId,
      slug: profile.slug,
      isPublic: profile.isPublic,
      fullName: profile.fullName,
      subtitle: configuredSubtitle || undefined,
      headline: profile.headline || undefined,
      location: configuredLocation || undefined,
      affiliation: profile.affiliation || undefined,
      bio: profile.bio || undefined,
      language: this.normalizeLanguage(profile.language || PUBLIC_CV_DEFAULT_LANGUAGE),
      pdfUrl: resolvedPdfUrl,
      links: {
        orcidId: resolvedOrcidId,
        orcidUrl: resolvedOrcidUrl,
        linkedinUrl: resolvedLinkedin || undefined,
        researchGateUrl: resolvedResearchGate || undefined,
        email: isContactVisible ? profile.links?.email || undefined : undefined
      },
      contactSummary: isContactVisible
        ? configuredContactSummary || profile.links?.email || undefined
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
