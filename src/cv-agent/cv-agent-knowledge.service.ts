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

@Injectable()
export class CvAgentKnowledgeService {
  constructor(
    @InjectModel(CvAgentKnowledge.name)
    private readonly knowledge: Model<CvAgentKnowledgeDocument>
  ) {}

  async get(userId: string): Promise<CvAgentKnowledgePayload | null> {
    const ownerId = this.objectId(userId);
    const document = await this.knowledge.findOne({ userId: ownerId }).lean().exec();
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

  async upsert(userId: string, payload: CvAgentKnowledgePayload): Promise<void> {
    const ownerId = this.objectId(userId);
    await this.knowledge.updateOne(
      { userId: ownerId },
      {
        $set: {
          version: payload.version,
          profile: payload.profile,
          criteria: payload.criteria,
          memory: payload.memory,
          workflow: payload.workflow,
          historicalReferences: payload.historicalReferences
        }
      },
      { upsert: true }
    ).exec();
  }

  private objectId(value: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(value)) throw new NotFoundException('user_not_found');
    return new Types.ObjectId(value);
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  }
}
