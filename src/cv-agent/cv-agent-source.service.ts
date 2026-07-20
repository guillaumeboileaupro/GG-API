import { createHash } from 'crypto';
import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { corpusTokens, CvAgentHistoricalReference, historicalReference } from './cv-agent-corpus';
import { CvAgentLatexSupportFile } from './cv-agent-latex.service';
import { CvAgentSource, CvAgentSourceDocument, CvAgentSourceKind, CvAgentSourceType } from './schemas/cv-agent-source.schema';

export type ImportedCvAgentSource = {
  repository: string;
  sourceType?: CvAgentSourceType;
  archiveName?: string;
  branch: string;
  commitSha: string;
  path: string;
  kind: CvAgentSourceKind;
  content: string;
  metadata?: Record<string, unknown>;
};

@Injectable()
export class CvAgentSourceService {
  constructor(
    @InjectModel(CvAgentSource.name)
    private readonly sources: Model<CvAgentSourceDocument>
  ) {}

  async replaceSnapshot(userId: string, items: ImportedCvAgentSource[]): Promise<void> {
    const ownerId = this.objectId(userId);
    if (items.length) {
      await this.sources.bulkWrite(items.map((item) => ({
        updateOne: {
          filter: { userId: ownerId, path: item.path },
          update: { $set: {
            ...item,
            userId: ownerId,
            sourceType: item.sourceType || 'manual_import',
            archiveName: item.archiveName || '',
            importedAt: new Date(),
            checksum: createHash('sha256').update(item.content).digest('hex'),
            metadata: item.metadata || {}
          } },
          upsert: true
        }
      })), { ordered: false });
    }
    const paths = items.map((item) => item.path);
    await this.sources.deleteMany(
      paths.length ? { userId: ownerId, path: { $nin: paths } } : { userId: ownerId }
    ).exec();
  }

  async status(userId: string) {
    const documents = await this.sources
      .find({ userId: this.objectId(userId) })
      .select({ kind: 1, repository: 1, sourceType: 1, archiveName: 1, branch: 1, commitSha: 1, importedAt: 1, updatedAt: 1 })
      .sort({ updatedAt: -1 })
      .lean()
      .exec();
    const counts: Record<string, number> = {};
    for (const document of documents) counts[String(document.kind)] = (counts[String(document.kind)] || 0) + 1;
    const latest = documents[0];
    return {
      total: documents.length,
      counts,
      repository: latest?.repository || '',
      sourceType: latest?.sourceType || '',
      archiveName: latest?.archiveName || '',
      branch: latest?.branch || '',
      commitSha: latest?.commitSha || '',
      importedAt: latest?.importedAt instanceof Date ? latest.importedAt.toISOString() : latest?.updatedAt instanceof Date ? latest.updatedAt.toISOString() : ''
    };
  }

  async promptSources(userId: string, maxCharacters = 80_000): Promise<Array<Record<string, unknown>>> {
    const documents = await this.sources.find({
      userId: this.objectId(userId),
      kind: { $in: ['profile', 'behavior', 'documentation'] }
    }).sort({ kind: 1, path: 1 }).lean().exec();
    const selected: Array<Record<string, unknown>> = [];
    let used = 0;
    for (const document of documents) {
      if (used >= maxCharacters) break;
      const content = String(document.content || '').slice(0, maxCharacters - used);
      if (!content) continue;
      selected.push({ path: document.path, kind: document.kind, content });
      used += content.length;
    }
    return selected;
  }

  async selectHistoricalReferences(userId: string, query: string): Promise<CvAgentHistoricalReference[]> {
    const documents = await this.sources.find({
      userId: this.objectId(userId),
      kind: 'historical_cv'
    }).sort({ path: 1 }).lean().exec();
    const queryTokens = corpusTokens(query);
    const references = documents
      .map((document) => historicalReference(document.path, String(document.content || ''), queryTokens))
      .filter((item): item is CvAgentHistoricalReference => Boolean(item))
      .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path))
      .slice(0, 6);
    if (references.length < 3) {
      throw new ServiceUnavailableException(`cv_agent_historical_references_missing:${references.length}/3`);
    }
    return references;
  }

  async latexSupportFiles(userId: string): Promise<CvAgentLatexSupportFile[]> {
    const documents = await this.sources.find({
      userId: this.objectId(userId),
      kind: 'template',
      path: /\.(cls|tex|bib|bst|png|jpe?g|webp)$/i
    }).sort({ path: 1 }).lean().exec();
    return documents
      .map((document) => ({
        path: document.path,
        content: String(document.content || ''),
        encoding: document.metadata?.encoding === 'base64' ? 'base64' as const : 'utf8' as const
      }))
      .filter((item) => item.content);
  }

  private objectId(value: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(value)) throw new NotFoundException('user_not_found');
    return new Types.ObjectId(value);
  }
}
