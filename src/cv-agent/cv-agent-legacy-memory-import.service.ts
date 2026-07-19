import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { UsersService } from '../users/users.service';
import { CvAgentKnowledgeService, CvAgentLearnedFact } from './cv-agent-knowledge.service';
import { CvAgentSession, CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

type JsonRecord = Record<string, unknown>;

@Injectable()
export class CvAgentLegacyMemoryImportService {
  constructor(
    private readonly users: UsersService,
    private readonly knowledge: CvAgentKnowledgeService,
    @InjectModel(CvAgentSession.name) private readonly sessions: Model<CvAgentSessionDocument>
  ) {}

  async import(userId: string, payload: unknown) {
    await this.assertOwner(userId);
    const root = this.record(payload);
    const facts = this.records(root.facts).slice(0, 5000);
    const chatMessages = this.records(root.chatMessages || root.chat_messages).slice(0, 10000);
    const offers = this.records(root.offers).slice(0, 5000);
    const questions = this.records(root.questions).slice(0, 10000);
    const matches = this.records(root.matches).slice(0, 5000);
    if (!facts.length && !chatMessages.length && !offers.length && !questions.length && !matches.length) {
      throw new BadRequestException('cv_agent_legacy_memory_empty');
    }

    const learnedFacts = facts.map((fact) => this.fact(fact)).filter((fact): fact is CvAgentLearnedFact => Boolean(fact));
    await this.knowledge.appendLearnedFacts(userId, learnedFacts);
    await this.knowledge.mergeMemory(userId, {
      legacyProfileDb: {
        importedAt: new Date().toISOString(),
        facts,
        chatMessages,
        offers,
        questions,
        matches
      }
    });

    const normalizedMessages = chatMessages
      .map((item) => ({
        role: this.text(item.role) === 'assistant' ? 'assistant' as const : 'user' as const,
        content: this.text(item.content),
        createdAt: this.text(item.created_at || item.createdAt) || new Date().toISOString()
      }))
      .filter((item) => item.content);
    if (normalizedMessages.length) {
      const ownerId = new Types.ObjectId(userId);
      await this.sessions.updateOne(
        { userId: ownerId },
        { $set: { userId: ownerId, messages: normalizedMessages.slice(-100) } },
        { upsert: true }
      ).exec();
    }

    return {
      ok: true as const,
      facts: learnedFacts.length,
      chatMessages: chatMessages.length,
      activeChatMessages: Math.min(normalizedMessages.length, 100),
      offers: offers.length,
      questions: questions.length,
      matches: matches.length
    };
  }

  private fact(value: JsonRecord): CvAgentLearnedFact | null {
    const category = this.text(value.category);
    const factKey = this.text(value.fact_key || value.factKey);
    const factValue = this.text(value.value);
    if (!category || !factKey || !factValue) return null;
    const originalStatus = this.text(value.status);
    const status: CvAgentLearnedFact['status'] = originalStatus === 'uncertain'
      ? 'uncertain'
      : originalStatus === 'rejected'
        ? 'rejected'
        : 'confirmed';
    const confidence = typeof value.confidence === 'number'
      ? Math.max(0, Math.min(1, value.confidence))
      : 1;
    return {
      category,
      factKey,
      value: factValue,
      status,
      confidence,
      sourceQuote: this.text(value.source_ref || value.sourceRef) || factValue,
      sourceType: 'manual_import',
      tags: Array.isArray(value.tags) ? value.tags.map((item) => this.text(item)).filter(Boolean) : [],
      learnedAt: this.text(value.updated_at || value.updatedAt || value.created_at || value.createdAt) || new Date().toISOString()
    };
  }

  private async assertOwner(userId: string): Promise<void> {
    const ownerEmail = String(process.env.CV_AGENT_PRIVATE_OWNER_EMAIL || '').trim().toLowerCase();
    const user = await this.users.findById(userId);
    if (!ownerEmail || user.email.toLowerCase() !== ownerEmail) {
      throw new ForbiddenException('cv_agent_private_knowledge_forbidden');
    }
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
