import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { basename, extname, join, relative } from 'path';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { UsersService } from '../users/users.service';
import {
  GUILLAUME_AGENT_WORKFLOW_RULES,
  GUILLAUME_KNOWLEDGE_OWNER_EMAIL
} from './guillaume-knowledge.seed';
import { CvAgentKnowledge, CvAgentKnowledgeDocument } from './schemas/cv-agent-knowledge.schema';

type JsonRecord = Record<string, unknown>;

export type CvAgentReference = {
  sourceId: string;
  filename: string;
  sourcePath: string;
  tagline: string;
  score: number;
  plainText: string;
  metrics: {
    characters: number;
    lines: number;
    bulletLikeLines: number;
  };
};

export type CvAgentKnowledgeContext = {
  decisionProfile: JsonRecord;
  memoryFacts: JsonRecord[];
  workflowRules: JsonRecord;
  references: CvAgentReference[];
  sourceDigest: string;
};

type ImportedKnowledge = {
  decisionProfile: JsonRecord;
  memoryFacts: JsonRecord[];
  historicalCvs: JsonRecord[];
  sourceDigest: string;
};

@Injectable()
export class CvAgentKnowledgeService {
  private readonly ownerEmail = (process.env.CV_AGENT_OWNER_EMAIL || GUILLAUME_KNOWLEDGE_OWNER_EMAIL)
    .trim()
    .toLowerCase();
  private readonly sourceRoot = (process.env.CV_AGENT_SOURCE_ROOT || '/cv-agent-source').trim();

  constructor(
    @InjectModel(CvAgentKnowledge.name)
    private readonly knowledgeModel: Model<CvAgentKnowledgeDocument>,
    private readonly users: UsersService
  ) {}

  async assertOwner(userId: string): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) throw new NotFoundException('cv_agent_not_available');
    const user = await this.users.findById(userId);
    if (!this.ownerEmail || user.email.trim().toLowerCase() !== this.ownerEmail) {
      throw new NotFoundException('cv_agent_not_available');
    }
  }

  async ensure(userId: string): Promise<CvAgentKnowledgeDocument> {
    await this.assertOwner(userId);
    const ownerId = new Types.ObjectId(userId);
    const existing = await this.knowledgeModel.findOne({ userId: ownerId }).exec();
    if (existing) return existing;
    return this.reimport(userId);
  }

  async reimport(userId: string): Promise<CvAgentKnowledgeDocument> {
    await this.assertOwner(userId);
    const ownerId = new Types.ObjectId(userId);
    const imported = this.importSourceDirectory();
    return this.knowledgeModel
      .findOneAndUpdate(
        { userId: ownerId },
        {
          $set: {
            ownerEmail: this.ownerEmail,
            schemaVersion: 2,
            decisionProfile: imported.decisionProfile,
            memoryFacts: imported.memoryFacts,
            historicalCvs: imported.historicalCvs,
            workflowRules: GUILLAUME_AGENT_WORKFLOW_RULES,
            sourceDigest: imported.sourceDigest,
            initializedAt: new Date()
          },
          $setOnInsert: { userId: ownerId }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      )
      .exec() as Promise<CvAgentKnowledgeDocument>;
  }

  async summary(userId: string) {
    const knowledge = await this.ensure(userId);
    const decisionProfile = this.asRecord(knowledge.decisionProfile);
    const structured = this.asRecord(decisionProfile.structured);
    return {
      ownerOnly: true,
      ownerEmail: knowledge.ownerEmail,
      sourceRoot: this.sourceRoot,
      sourceAvailable: existsSync(this.sourceRoot),
      schemaVersion: knowledge.schemaVersion,
      sourceDigest: knowledge.sourceDigest,
      competencies: Object.keys(this.asRecord(structured.competencies)).length,
      experiences: this.asRecordArray(structured.experiences).length,
      education: this.asRecordArray(structured.education).length,
      projects: this.asRecordArray(structured.projects).length,
      researchOutputs: this.asRecordArray(structured.publications_and_research_outputs).length,
      memoryFacts: (knowledge.memoryFacts || []).length,
      historicalCvs: (knowledge.historicalCvs || []).length,
      sourceDocuments: this.asRecordArray(decisionProfile.sourceDocuments).length,
      initializedAt: knowledge.initializedAt?.toISOString() || '',
      updatedAt: knowledge.updatedAt?.toISOString() || ''
    };
  }

  async context(userId: string, query: string): Promise<CvAgentKnowledgeContext> {
    const knowledge = await this.ensure(userId);
    return {
      decisionProfile: this.asRecord(knowledge.decisionProfile),
      memoryFacts: (knowledge.memoryFacts || [])
        .map((item) => this.asRecord(item))
        .filter((item) => this.asString(item.status) !== 'rejected'),
      workflowRules: this.asRecord(knowledge.workflowRules),
      references: this.selectReferences(knowledge.historicalCvs || [], query),
      sourceDigest: knowledge.sourceDigest
    };
  }

  private importSourceDirectory(): ImportedKnowledge {
    if (!existsSync(this.sourceRoot)) {
      return {
        decisionProfile: {
          structured: {},
          sourceDocuments: [],
          importWarning: `Source directory not found: ${this.sourceRoot}`
        },
        memoryFacts: [],
        historicalCvs: [],
        sourceDigest: this.digest('missing-source')
      };
    }

    const paths = this.walk(this.sourceRoot);
    const sourceDocuments: JsonRecord[] = [];
    const historicalCvs: JsonRecord[] = [];
    let structured: JsonRecord = {};
    let memoryFacts: JsonRecord[] = [];

    for (const path of paths) {
      const relativePath = relative(this.sourceRoot, path).replaceAll('\\', '/');
      const lowerPath = relativePath.toLowerCase();
      const extension = extname(path).toLowerCase();
      const content = readFileSync(path, 'utf8');

      if (
        extension === '.json' &&
        (lowerPath.includes('decision_profile') || lowerPath.includes('guillaume_decision_profile'))
      ) {
        const parsed = this.parseJson(content);
        if (Object.keys(parsed).length) structured = parsed;
      }

      if (
        extension === '.json' &&
        (lowerPath.includes('private_profile_seed') || lowerPath.includes('profile_seed_guillaume'))
      ) {
        memoryFacts = this.asRecordArray(this.parseJson(content).facts);
      }

      if (
        extension === '.yaml' ||
        extension === '.yml' ||
        lowerPath.endsWith('agent_instructions.md') ||
        lowerPath.endsWith('readme.md')
      ) {
        sourceDocuments.push({
          sourceId: `source-${this.digest(relativePath).slice(0, 12)}`,
          sourcePath: relativePath,
          kind: extension.replace('.', '') || 'markdown',
          content: content.slice(0, 80_000)
        });
      }

      if (extension === '.tex' && /(^|\/)cv[^/]*\.tex$/i.test(relativePath)) {
        const plainText = this.stripTex(content);
        historicalCvs.push({
          sourceId: `cv-${this.digest(relativePath).slice(0, 12)}`,
          filename: basename(path),
          sourcePath: relativePath,
          tagline: this.tagline(content) || basename(path, extension),
          plainText: plainText.slice(0, 40_000),
          metrics: {
            characters: plainText.length,
            lines: plainText.split('\n').filter(Boolean).length,
            bulletLikeLines: plainText.split('\n').filter((line) => line.length >= 25).length
          }
        });
      }
    }

    const digestInput = JSON.stringify({
      structured,
      memoryFacts,
      sourceDocuments: sourceDocuments.map((item) => ({
        sourcePath: item.sourcePath,
        hash: this.digest(this.asString(item.content))
      })),
      historicalCvs: historicalCvs.map((item) => ({
        sourcePath: item.sourcePath,
        hash: this.digest(this.asString(item.plainText))
      }))
    });

    return {
      decisionProfile: { structured, sourceDocuments },
      memoryFacts,
      historicalCvs,
      sourceDigest: this.digest(digestInput)
    };
  }

  private selectReferences(items: Array<Record<string, unknown>>, query: string): CvAgentReference[] {
    const queryTokens = this.tokens(query);
    const ranked = items
      .map((raw) => {
        const item = this.asRecord(raw);
        const searchable = [
          this.asString(item.filename),
          this.asString(item.tagline),
          this.asString(item.plainText)
        ].join('\n');
        const tokens = this.tokens(searchable);
        let score = 0;
        for (const token of queryTokens) {
          if (tokens.has(token)) score += token.length >= 8 ? 3 : 1;
          if (this.asString(item.filename).toLowerCase().includes(token)) score += 4;
        }
        const metrics = this.asRecord(item.metrics);
        return {
          sourceId: this.asString(item.sourceId),
          filename: this.asString(item.filename),
          sourcePath: this.asString(item.sourcePath),
          tagline: this.asString(item.tagline),
          score,
          plainText: this.asString(item.plainText).slice(0, 14_000),
          metrics: {
            characters: this.asNumber(metrics.characters, 0),
            lines: this.asNumber(metrics.lines, 0),
            bulletLikeLines: this.asNumber(metrics.bulletLikeLines, 0)
          }
        };
      })
      .filter((item) => item.sourceId && item.filename)
      .sort((left, right) => right.score - left.score || left.filename.localeCompare(right.filename));

    const positive = ranked.filter((item) => item.score > 0).length;
    const count = Math.min(6, Math.max(3, positive));
    return ranked.slice(0, Math.min(count, ranked.length));
  }

  private walk(root: string): string[] {
    const files: string[] = [];
    const visit = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (['.git', 'node_modules', '.venv', 'dist', 'build', '__pycache__'].includes(entry.name)) continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) visit(path);
        else if (entry.isFile() && statSync(path).size <= 2_000_000) files.push(path);
      }
    };
    visit(root);
    return files.sort();
  }

  private stripTex(value: string): string {
    const document = value.includes('\\begin{document}')
      ? value.split('\\begin{document}', 2)[1]
      : value;
    return document
      .replace(/(?<!\\)%.*$/gm, '')
      .replace(/\\href\{[^{}]*\}\{([^{}]*)\}/g, '$1')
      .replace(/\\(?:textbf|textit|emph|cvtag|name|tagline)\{([^{}]*)\}/g, '$1')
      .replace(/\\[A-Za-z@]+(?:\[[^\]]*\])?/g, ' ')
      .replace(/[{}]/g, ' ')
      .replace(/\\&/g, '&')
      .replace(/\\%/g, '%')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line.length >= 3)
      .join('\n');
  }

  private tagline(value: string): string {
    const match = value.match(/\\tagline\{([^{}]+)\}/);
    return match?.[1]?.replace(/\\&/g, '&').trim() || '';
  }

  private parseJson(value: string): JsonRecord {
    try {
      return this.asRecord(JSON.parse(value));
    } catch {
      return {};
    }
  }

  private digest(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private tokens(value: string): Set<string> {
    return new Set(
      value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .match(/[a-z0-9+#.-]{3,}/g)
        ?.filter((token) => !['avec', 'dans', 'pour', 'des', 'les', 'une', 'and', 'the', 'with'].includes(token)) || []
    );
  }

  private asRecord(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
  }

  private asRecordArray(value: unknown): JsonRecord[] {
    return Array.isArray(value)
      ? value.map((item) => this.asRecord(item)).filter((item) => Object.keys(item).length > 0)
      : [];
  }

  private asString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private asNumber(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }
}
