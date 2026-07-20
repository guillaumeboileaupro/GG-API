import { BadRequestException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { execFile } from 'child_process';
import { createHash, randomUUID } from 'crypto';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import { Model, Types } from 'mongoose';
import { UsersService } from '../users/users.service';
import { CvAgentKnowledgeService, CvAgentLearnedFact } from './cv-agent-knowledge.service';
import { corpusTokens, historicalCvFragments, historicalCvTagline, plainLatexText } from './cv-agent-corpus';
import { CvAgentSession, CvAgentSessionDocument } from './schemas/cv-agent-session.schema';
import { CvAgentSourceKind } from './schemas/cv-agent-source.schema';
import { CvAgentSourceService, ImportedCvAgentSource } from './cv-agent-source.service';

type ZipLibrary = {
  unzipSync: (buffer: Uint8Array) => Record<string, Uint8Array>;
  strFromU8: (buffer: Uint8Array) => string;
};

type ImportSummary = {
  ok: true;
  dryRun: boolean;
  archiveName: string;
  checksum: string;
  totalEntries: number;
  imported: number;
  skipped: number;
  counts: Record<string, number>;
  skippedReasons: Record<string, number>;
  facts: number;
  competencies: number;
  legacySqlite: boolean;
  status?: Awaited<ReturnType<CvAgentSourceService['status']>>;
};

type JsonRecord = Record<string, unknown>;
type LegacySqliteProfile = {
  path: string;
  checksum: string;
  facts: JsonRecord[];
  factTags: JsonRecord[];
  offers: JsonRecord[];
  questions: JsonRecord[];
  matches: JsonRecord[];
  chatMessages: JsonRecord[];
};

const execFileAsync = promisify(execFile);

@Injectable()
export class CvAgentArchiveImportService {
  private readonly maxEntries = 25_000;
  private readonly maxUncompressedBytes = 650 * 1024 * 1024;
  private readonly maxTextFileBytes = 1_500_000;

  constructor(
    private readonly sourceService: CvAgentSourceService,
    private readonly usersService: UsersService,
    private readonly knowledgeService: CvAgentKnowledgeService,
    @Optional() @InjectModel(CvAgentSession.name) private readonly sessions?: Model<CvAgentSessionDocument>
  ) {}

  async importZip(userId: string, file: Express.Multer.File, dryRun = false): Promise<ImportSummary> {
    await this.assertPrivateOwner(userId);
    if (!file?.buffer?.length) throw new BadRequestException('cv_agent_archive_file_missing');
    const archiveName = this.archiveName(file.originalname || 'cv-agent-archive.zip');
    const checksum = createHash('sha256').update(file.buffer).digest('hex');
    const zip = this.zipLib();
    const archive = zip.unzipSync(new Uint8Array(file.buffer));
    const entries = Object.entries(archive).map(([rawPath, data]) => ({ path: this.safePath(rawPath), data }));
    if (!entries.length) throw new BadRequestException('cv_agent_archive_empty');
    if (entries.length > this.maxEntries) throw new BadRequestException('cv_agent_archive_too_many_entries');
    const root = this.commonRoot(entries.map((entry) => entry.path));

    const sources: ImportedCvAgentSource[] = [];
    const skippedReasons: Record<string, number> = {};
    let legacySqliteEntry: { path: string; data: Uint8Array } | null = null;
    let totalUncompressed = 0;
    for (const entry of entries) {
      const path = root && entry.path.startsWith(root) ? entry.path.slice(root.length) : entry.path;
      const data = entry.data;
      totalUncompressed += data.length;
      if (totalUncompressed > this.maxUncompressedBytes) throw new BadRequestException('cv_agent_archive_too_large');
      if (/^data\/profile\.db$/i.test(path)) {
        legacySqliteEntry = { path, data };
        skippedReasons.legacy_sqlite_imported = (skippedReasons.legacy_sqlite_imported || 0) + 1;
        continue;
      }
      const skipReason = this.skipReason(path, data.length);
      if (skipReason) {
        skippedReasons[skipReason] = (skippedReasons[skipReason] || 0) + 1;
        continue;
      }
      const binaryAsset = this.isLatexImage(path);
      const content = binaryAsset ? Buffer.from(data).toString('base64') : zip.strFromU8(data);
      const kind = this.kind(path, content);
      sources.push({
        repository: archiveName,
        sourceType: 'local_zip',
        archiveName,
        branch: 'local-archive',
        commitSha: checksum,
        path,
        kind,
        content,
        metadata: { archiveName, sourceType: 'local_zip', size: data.length, encoding: binaryAsset ? 'base64' : 'utf8', ...this.sourceMetadata(path, kind, content) }
      });
    }

    const counts: Record<string, number> = {};
    for (const source of sources) counts[source.kind] = (counts[source.kind] || 0) + 1;
    let status: ImportSummary['status'];
    let legacySqlite: LegacySqliteProfile | null = null;
    if (!dryRun) {
      legacySqlite = legacySqliteEntry ? await this.importLegacySqlite(legacySqliteEntry.path, legacySqliteEntry.data) : null;
      await this.sourceService.replaceSnapshot(userId, sources);
      await this.importStructuredKnowledge(userId, archiveName, checksum, sources, legacySqlite);
      status = await this.sourceService.status(userId);
    }
    const structured = this.structuredSummary(sources);
    return { ok: true, dryRun, archiveName, checksum, totalEntries: entries.length, imported: sources.length, skipped: entries.length - sources.length, counts, skippedReasons, ...structured, legacySqlite: Boolean(legacySqliteEntry), status };
  }

  private async importStructuredKnowledge(userId: string, archiveName: string, checksum: string, sources: ImportedCvAgentSource[], legacySqlite: LegacySqliteProfile | null): Promise<void> {
    const seed = this.jsonSource(sources, /(^|\/)private_profile_seed_guillaume\.json$/i);
    const profile = this.jsonSource(sources, /(^|\/)guillaume_profile_connaissance_complete_v4\.json$/i)
      || this.jsonSource(sources, /(^|\/)guillaume_profile_connaissance_complete_v4\(\d+\)\.json$/i);
    const decisions = sources
      .filter((source) => /(^|\/)guillaume_decision_profile.*\.json$/i.test(source.path))
      .map((source) => ({ path: source.path, content: this.parseJson(source.content) }))
      .filter((item): item is { path: string; content: JsonRecord } => Boolean(item.content));
    const seedFacts = this.records(seed?.facts);
    const sqliteFacts = legacySqlite?.facts || [];
    const learnedFacts = [...seedFacts, ...sqliteFacts].map((fact) => this.learnedFact(fact)).filter((fact): fact is CvAgentLearnedFact => Boolean(fact));
    const profileRecord = this.record(profile);
    const yamlProfiles = sources
      .filter((source) => source.kind === 'profile' && /\.ya?ml$/i.test(source.path))
      .map((source) => ({ path: source.path, content: source.content, parsed: this.parseYaml(source.content) }));
    const historicalReferences = sources
      .filter((source) => source.kind === 'historical_cv')
      .map((source) => ({
        path: source.path,
        size: source.content.length,
        checksum: createHash('sha256').update(source.content).digest('hex'),
        tagline: this.text(source.metadata?.tagline),
        fragments: Array.isArray(source.metadata?.fragments) ? source.metadata.fragments : [],
        tokens: Array.isArray(source.metadata?.tokens) ? source.metadata.tokens : []
      }));

    await this.knowledgeService.upsert(userId, {
      version: `local-archive:${checksum.slice(0, 12)}`,
      profile: {
        importedProfile: profileRecord,
        professionalIdentity: this.record(profileRecord.professional_identity),
        experiences: this.records(profileRecord.experiences),
        education: this.records(profileRecord.education),
        languages: this.records(profileRecord.languages),
        projects: this.records(profileRecord.projects),
        competencies: this.record(profileRecord.competencies)
      },
      criteria: {
        careerPreferences: this.record(profileRecord.career_preferences),
        hardRules: this.records(profileRecord.hard_rules),
        matchEnginePolicy: this.record(profileRecord.match_engine_policy),
        knowledgePolicy: this.record(profileRecord.knowledge_policy),
        knowledgeSeparation: this.record(profileRecord.knowledge_separation),
        decisionSemantics: this.record(profileRecord.decision_semantics),
        roleFitProfiles: this.record(profileRecord.role_fit_profiles),
        decisionProfiles: decisions
      },
      memory: {
        importedArchive: {
          archiveName,
          checksum,
          importedAt: new Date().toISOString(),
          sourceFiles: sources.length,
          seedFacts: seedFacts.length,
          sqliteFacts: sqliteFacts.length,
          competencies: Object.keys(this.record(profileRecord.competencies)).length
        },
        importedSeedFacts: seedFacts,
        legacyProfileDb: legacySqlite ? {
          importedAt: new Date().toISOString(),
          path: legacySqlite.path,
          checksum: legacySqlite.checksum,
          facts: legacySqlite.facts,
          factTags: legacySqlite.factTags,
          chatMessages: legacySqlite.chatMessages,
          offers: legacySqlite.offers,
          questions: legacySqlite.questions,
          matches: legacySqlite.matches
        } : undefined,
        yamlProfiles
      },
      workflow: {
        sourceRegistry: this.record(profileRecord.source_registry),
        purpose: this.text(profileRecord.purpose),
        limitations: profileRecord.limitations,
        revisionNote: this.text(profileRecord.revision_note)
      },
      historicalReferences
    });
    await this.knowledgeService.appendLearnedFacts(userId, learnedFacts);
    await this.importActiveConversation(userId, legacySqlite?.chatMessages || []);
  }

  private structuredSummary(sources: ImportedCvAgentSource[]): { facts: number; competencies: number } {
    const seed = this.jsonSource(sources, /(^|\/)private_profile_seed_guillaume\.json$/i);
    const profile = this.jsonSource(sources, /(^|\/)guillaume_profile_connaissance_complete_v4\.json$/i)
      || this.jsonSource(sources, /(^|\/)guillaume_profile_connaissance_complete_v4\(\d+\)\.json$/i);
    return {
      facts: this.records(seed?.facts).length,
      competencies: Object.keys(this.record(this.record(profile).competencies)).length
    };
  }

  private async assertPrivateOwner(userId: string): Promise<void> {
    const ownerEmail = String(process.env.CV_AGENT_PRIVATE_OWNER_EMAIL || '').trim().toLowerCase();
    const user = await this.usersService.findById(userId);
    if (!ownerEmail || user.email.toLowerCase() !== ownerEmail) throw new ForbiddenException('cv_agent_private_knowledge_forbidden');
  }

  private safePath(path: string): string {
    const normalized = path.replace(/\\/g, '/').replace(/^\.\/+/, '');
    if (!normalized || normalized.startsWith('/') || normalized.includes('\0') || normalized.split('/').includes('..')) {
      throw new BadRequestException('cv_agent_archive_invalid_path');
    }
    return normalized;
  }

  private commonRoot(paths: string[]): string {
    const firstSegments = new Set(paths.map((path) => path.split('/')[0]).filter(Boolean));
    if (firstSegments.size !== 1) return '';
    const [root] = Array.from(firstSegments);
    if (['applications', 'data', 'docs', 'job_agent', 'profile', 'scripts', 'templates', 'tests'].includes(root.toLowerCase())) return '';
    return paths.some((path) => path.startsWith(`${root}/`)) ? `${root}/` : '';
  }

  private skipReason(path: string, size: number): string {
    const lower = path.toLowerCase();
    if (lower.endsWith('/')) return 'directory';
    if (size <= 0) return 'empty';
    if (size > this.maxTextFileBytes) return 'text_file_too_large';
    if (/(^|\/)(\.venv|venv|node_modules|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|dist|build|coverage)\//.test(lower)) return 'cache_or_dependency';
    if (lower.startsWith('.git/') || lower.includes('/.git/')) return 'git_metadata';
    if (lower.endsWith('.env') || lower.includes('/.env')) return 'secret_file';
    if (this.isLatexImage(lower)) return '';
    if (/\.(pdf|gif|sqlite3?|db|zip|tar|gz|pyc|so|dylib|dll|exe)$/i.test(lower)) return 'binary_or_deferred';
    if (['makefile', 'readme', 'license'].includes(lower)) return '';
    if (!/\.(py|ya?ml|json|md|tex|cls|bib|bst|sty|toml|txt|ini|cfg|mjs|sh|gitignore)$/i.test(lower)) return 'unsupported_extension';
    return '';
  }

  private kind(path: string, content = ''): CvAgentSourceKind {
    const lower = path.toLowerCase();
    if (lower.startsWith('profile/') || (/guillaume/.test(lower) && /(profile|decision|connaissance)/.test(lower) && lower.endsWith('.json'))) return 'profile';
    if (/^applications\/.+\/cv[^/]*\.tex$/i.test(path)) return 'historical_cv';
    if (/\.tex$/i.test(lower) && /\\documentclass(?:\[[^\]]*])?\{[^{}]*altacv[^{}]*}/i.test(content)) return 'template';
    if (lower.startsWith('templates/') || lower.startsWith('applications/_shared/') || /\.(cls|bib|bst|sty)$/i.test(lower) || this.isLatexImage(lower)) return 'template';
    if (lower.startsWith('tests/')) return 'test';
    if (lower.startsWith('job_agent/') || lower.startsWith('scripts/')) return 'behavior';
    if (lower.startsWith('docs/') || lower.endsWith('.md') || lower === 'readme') return 'documentation';
    return 'other';
  }

  private archiveName(name: string): string {
    return name.replace(/[^\w .()-]/g, '_').slice(0, 180) || 'cv-agent-archive.zip';
  }

  private isLatexImage(path: string): boolean {
    return /\.(png|jpe?g|webp)$/i.test(path);
  }

  private zipLib(): ZipLibrary {
    return require('fflate') as ZipLibrary;
  }

  private jsonSource(sources: ImportedCvAgentSource[], pattern: RegExp): JsonRecord | null {
    const source = sources.find((item) => pattern.test(item.path));
    return source ? this.parseJson(source.content) : null;
  }

  private parseJson(content: string): JsonRecord | null {
    try {
      return this.record(JSON.parse(content) as unknown);
    } catch {
      return null;
    }
  }

  private parseYaml(content: string): JsonRecord | JsonRecord[] | null {
    try {
      const yaml = require('js-yaml') as { load: (input: string) => unknown };
      const parsed = yaml.load(content);
      if (Array.isArray(parsed)) return parsed.map((item) => this.record(item)).filter((item) => Object.keys(item).length > 0);
      return this.record(parsed);
    } catch {
      return null;
    }
  }

  private async importLegacySqlite(path: string, data: Uint8Array): Promise<LegacySqliteProfile> {
    const directory = await mkdtemp(join(tmpdir(), 'cv-agent-sqlite-'));
    const databasePath = join(directory, `${randomUUID()}.db`);
    try {
      await writeFile(databasePath, Buffer.from(data));
      const tables = new Set((await this.querySqlite(databasePath, "select name from sqlite_master where type='table'"))
        .map((row) => this.text(row.name))
        .filter(Boolean));
      const facts = tables.has('facts') ? await this.querySqlite(databasePath, 'select * from facts limit 5000') : [];
      const factTags = tables.has('fact_tags') ? await this.querySqlite(databasePath, 'select * from fact_tags limit 20000') : [];
      const tagsByFact = new Map<string, string[]>();
      for (const tag of factTags) {
        const factId = String(tag.fact_id || '');
        const value = this.text(tag.tag);
        if (!factId || !value) continue;
        tagsByFact.set(factId, [...(tagsByFact.get(factId) || []), value]);
      }
      const taggedFacts = facts.map((fact) => ({ ...fact, tags: tagsByFact.get(String(fact.id || '')) || [] }));
      return {
        path,
        checksum: createHash('sha256').update(Buffer.from(data)).digest('hex'),
        facts: taggedFacts,
        factTags,
        offers: tables.has('offers') ? await this.querySqlite(databasePath, 'select * from offers limit 5000') : [],
        questions: tables.has('questions') ? await this.querySqlite(databasePath, 'select * from questions limit 10000') : [],
        matches: tables.has('matches') ? await this.querySqlite(databasePath, 'select * from matches limit 5000') : [],
        chatMessages: tables.has('chat_messages') ? await this.querySqlite(databasePath, 'select * from chat_messages order by id desc limit 100') : []
      };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private async importActiveConversation(userId: string, chatMessages: JsonRecord[]): Promise<void> {
    if (!this.sessions || !chatMessages.length) return;
    const normalized = chatMessages
      .slice()
      .reverse()
      .map((item) => ({
        role: this.text(item.role) === 'assistant' ? 'assistant' as const : 'user' as const,
        content: this.text(item.content),
        createdAt: this.text(item.created_at || item.createdAt) || new Date().toISOString()
      }))
      .filter((item) => item.content)
      .slice(-100);
    if (!normalized.length) return;
    const ownerId = new Types.ObjectId(userId);
    await this.sessions.updateOne(
      { userId: ownerId },
      { $set: { userId: ownerId, messages: normalized } },
      { upsert: true }
    ).exec();
  }

  private async querySqlite(databasePath: string, sql: string): Promise<JsonRecord[]> {
    const { stdout } = await execFileAsync(this.sqliteBinary(), ['-json', databasePath, sql], { maxBuffer: 16 * 1024 * 1024 });
    try {
      return this.records(JSON.parse(stdout || '[]') as unknown);
    } catch {
      return [];
    }
  }

  private sqliteBinary(): string {
    return process.env.CV_AGENT_SQLITE_BIN || 'sqlite3';
  }

  private sourceMetadata(path: string, kind: CvAgentSourceKind, content: string): Record<string, unknown> {
    if (kind !== 'historical_cv') return {};
    const plain = plainLatexText(content);
    const fragments = historicalCvFragments(content);
    return {
      tagline: historicalCvTagline(content),
      textSize: plain.length,
      tokenCount: corpusTokens(`${path}\n${plain}`).size,
      tokens: Array.from(corpusTokens(`${path}\n${plain}`)).slice(0, 120),
      fragments
    };
  }

  private learnedFact(value: JsonRecord): CvAgentLearnedFact | null {
    const category = this.text(value.category);
    const factKey = this.text(value.fact_key || value.factKey);
    const factValue = this.text(value.value);
    if (!category || !factKey || !factValue) return null;
    const rawStatus = this.text(value.status);
    const status: CvAgentLearnedFact['status'] = rawStatus === 'uncertain'
      ? 'uncertain'
      : rawStatus === 'rejected'
        ? 'rejected'
        : rawStatus === 'contradictory'
          ? 'contradictory'
          : 'confirmed';
    const confidence = typeof value.confidence === 'number' ? Math.max(0, Math.min(1, value.confidence)) : 1;
    return {
      category,
      factKey,
      value: factValue,
      status,
      confidence,
      sourceQuote: this.text(value.source_ref || value.sourceRef) || factValue,
      sourceType: 'manual_import',
      tags: Array.isArray(value.tags) ? value.tags.map((item) => this.text(item)).filter(Boolean) : [],
      learnedAt: this.text(value.source_date || value.sourceDate || value.updated_at || value.updatedAt || value.created_at || value.createdAt) || new Date().toISOString()
    };
  }

  private record(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
  }

  private records(value: unknown): JsonRecord[] {
    return Array.isArray(value) ? value.map((item) => this.record(item)).filter((item) => Object.keys(item).length > 0) : [];
  }

  private text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }
}
