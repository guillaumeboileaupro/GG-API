import { Injectable, Logger } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { CvAgentKnowledgeService, CvAgentLearnedFact } from './cv-agent-knowledge.service';
import { CvAgentProviderService } from './cv-agent-provider.service';

type JsonRecord = Record<string, unknown>;

const FACTS_SCHEMA: JsonRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['facts'],
  properties: {
    facts: {
      type: 'array',
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['category', 'factKey', 'value', 'status', 'confidence', 'sourceQuote', 'tags'],
        properties: {
          category: { type: 'string' },
          factKey: { type: 'string' },
          value: { type: 'string' },
          status: { type: 'string', enum: ['confirmed', 'uncertain', 'rejected', 'contradictory'] },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          sourceQuote: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } }
        }
      }
    }
  }
};

@Injectable()
export class CvAgentMemoryLearningService {
  private readonly logger = new Logger(CvAgentMemoryLearningService.name);

  constructor(
    private readonly provider: CvAgentProviderService,
    private readonly users: UsersService,
    private readonly knowledge: CvAgentKnowledgeService
  ) {}

  async learnAfterSuccessfulChat(profile: JsonRecord, message: string, selector?: string): Promise<void> {
    if (!this.record(profile.privateKnowledge).version) return;
    const ownerEmail = String(process.env.CV_AGENT_PRIVATE_OWNER_EMAIL || '').trim().toLowerCase();
    if (!ownerEmail) return;
    const owner = await this.users.findByEmail(ownerEmail);
    if (!owner) return;
    try {
      const result = await this.provider.parseStructured<JsonRecord>({
        selector,
        schemaName: 'cv_agent_learned_facts',
        schema: FACTS_SCHEMA,
        system: [
          'Extrais uniquement les affirmations explicites de Guillaume sur lui-même, ses expériences, compétences, préférences ou corrections.',
          'N’infère rien et n’utilise aucune connaissance externe.',
          'Chaque sourceQuote doit être un extrait exact et continu du message fourni.',
          'Si le message ne contient aucun fait mémorisable, renvoie facts vide.',
          'Une négation ou une correction doit être conservée avec le statut rejected ou contradictory approprié.'
        ].join(' '),
        value: { message }
      });
      const facts = this.records(result.payload.facts)
        .map((item) => this.normalizeFact(item, message))
        .filter((item): item is CvAgentLearnedFact => Boolean(item));
      await this.knowledge.appendLearnedFacts(owner.id, facts);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Private fact extraction skipped: ${detail}`);
    }
  }

  private normalizeFact(value: JsonRecord, message: string): CvAgentLearnedFact | null {
    const sourceQuote = this.text(value.sourceQuote);
    const category = this.text(value.category);
    const factKey = this.text(value.factKey);
    const factValue = this.text(value.value);
    const status = this.text(value.status);
    if (!sourceQuote || !message.includes(sourceQuote) || !category || !factKey || !factValue) return null;
    if (!['confirmed', 'uncertain', 'rejected', 'contradictory'].includes(status)) return null;
    const confidence = typeof value.confidence === 'number'
      ? Math.max(0, Math.min(1, value.confidence))
      : 1;
    return {
      category,
      factKey,
      value: factValue,
      status: status as CvAgentLearnedFact['status'],
      confidence,
      sourceQuote,
      sourceType: 'private_chat',
      tags: Array.isArray(value.tags) ? value.tags.map((item) => this.text(item)).filter(Boolean) : [],
      learnedAt: new Date().toISOString()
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
