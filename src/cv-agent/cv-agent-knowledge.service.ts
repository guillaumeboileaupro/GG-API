import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CvAgentKnowledge, CvAgentKnowledgeDocument } from './schemas/cv-agent-knowledge.schema';

export type CvAgentKnowledgePayload = {
  version: string;
  profile: Record<string, unknown>;
  criteria: Record<string, unknown>;
  memory: Record<string, unknown>;
  workflow: Record<string, unknown>;
  historicalReferences: Array<Record<string, unknown>>;
};

export type CvAgentLearnedFact = {
  category: string;
  factKey: string;
  value: string;
  status: 'confirmed' | 'uncertain' | 'rejected' | 'contradictory';
  confidence: number;
  sourceQuote: string;
  sourceType: 'private_chat' | 'offer_interview' | 'manual_import';
  tags: string[];
  learnedAt: string;
};

@Injectable()
export class CvAgentKnowledgeService {
  constructor(
    @InjectModel(CvAgentKnowledge.name)
    private readonly knowledge: Model<CvAgentKnowledgeDocument>
  ) {}

  async get(userId: string): Promise<CvAgentKnowledgePayload | null> {
    const document = await this.knowledge.findOne({ userId: this.objectId(userId) }).lean().exec();
    if (!document) return null;
    return {
      version: document.version,
      profile: this.record(document.profile),
      criteria: this.record(document.criteria),
      memory: this.record(document.memory),
      workflow: this.record(document.workflow),
      historicalReferences: Array.isArray(document.historicalReferences)
        ? document.historicalReferences.map((item) => this.record(item))
        : []
    };
  }

  async summary(userId: string): Promise<Record<string, number | string>> {
    const document = await this.knowledge.findOne({ userId: this.objectId(userId) }).lean().exec();
    if (!document) return { version: '', facts: 0, competencies: 0, historicalReferences: 0 };
    const memory = this.record(document.memory);
    const profile = this.record(document.profile);
    const importedArchive = this.record(memory.importedArchive);
    const importedSeedFacts = Array.isArray(memory.importedSeedFacts) ? memory.importedSeedFacts : [];
    const learnedFacts = Array.isArray(memory.learnedFacts) ? memory.learnedFacts : [];
    const competencies = typeof importedArchive.competencies === 'number'
      ? importedArchive.competencies
      : Object.keys(this.record(profile.competencies)).length;
    return {
      version: String(document.version || ''),
      facts: Math.max(importedSeedFacts.length, learnedFacts.length),
      competencies,
      historicalReferences: Array.isArray(document.historicalReferences) ? document.historicalReferences.length : 0
    };
  }

  async upsert(userId: string, payload: CvAgentKnowledgePayload): Promise<void> {
    const ownerId = this.objectId(userId);
    const model = this.knowledge as Model<CvAgentKnowledgeDocument> & { findOne?: Model<CvAgentKnowledgeDocument>['findOne'] };
    const existing = typeof model.findOne === 'function'
      ? await model.findOne({ userId: ownerId }).lean().exec()
      : null;
    const existingMemory = this.record(existing?.memory);
    await this.knowledge.updateOne(
      { userId: ownerId },
      { $set: {
        version: payload.version,
        profile: payload.profile,
        criteria: payload.criteria,
        memory: { ...payload.memory, ...this.persistentMemory(existingMemory) },
        workflow: payload.workflow,
        historicalReferences: payload.historicalReferences
      } },
      { upsert: true }
    ).exec();
  }

  async appendLearnedFacts(userId: string, incoming: CvAgentLearnedFact[]): Promise<void> {
    if (!incoming.length) return;
    const document = await this.document(userId);
    const memory = this.record(document.memory);
    const current = Array.isArray(memory.learnedFacts) ? memory.learnedFacts.map((item) => this.record(item)) : [];
    const index = new Map<string, Record<string, unknown>>();
    for (const fact of current) index.set(this.factIdentity(fact), fact);
    for (const fact of incoming) index.set(this.factIdentity(fact), fact as unknown as Record<string, unknown>);
    document.memory = { ...memory, learnedFacts: [...index.values()].slice(-1000) };
    document.markModified('memory');
    await document.save();
  }

  async mergeMemory(userId: string, patch: Record<string, unknown>): Promise<void> {
    const document = await this.document(userId);
    document.memory = { ...this.record(document.memory), ...patch };
    document.markModified('memory');
    await document.save();
  }

  private async document(userId: string): Promise<CvAgentKnowledgeDocument> {
    const document = await this.knowledge.findOne({ userId: this.objectId(userId) }).exec();
    if (!document) throw new NotFoundException('cv_agent_private_knowledge_not_found');
    return document;
  }

  private persistentMemory(memory: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const key of ['learnedFacts', 'legacyProfileDb', 'legacyImport']) {
      if (memory[key] !== undefined) result[key] = memory[key];
    }
    return result;
  }

  private factIdentity(value: Record<string, unknown>): string {
    return [value.category, value.factKey, value.value]
      .map((item) => String(item || '').trim().toLowerCase())
      .join('|');
  }

  private objectId(value: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(value)) throw new NotFoundException('user_not_found');
    return new Types.ObjectId(value);
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }
}
