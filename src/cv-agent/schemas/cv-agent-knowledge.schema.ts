import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type CvAgentKnowledgeDocument = CvAgentKnowledge & Document;

@Schema({ timestamps: true, collection: 'cv_agent_knowledge' })
export class CvAgentKnowledge {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, lowercase: true, trim: true, index: true })
  ownerEmail!: string;

  @Prop({ required: true, default: 2 })
  schemaVersion!: number;

  @Prop({ type: Object, required: true })
  decisionProfile!: Record<string, unknown>;

  @Prop({ type: [Object], default: [] })
  memoryFacts!: Array<Record<string, unknown>>;

  @Prop({ type: [Object], default: [] })
  historicalCvs!: Array<Record<string, unknown>>;

  @Prop({ type: Object, required: true })
  workflowRules!: Record<string, unknown>;

  @Prop({ required: true })
  sourceDigest!: string;

  @Prop({ type: Date, required: true })
  initializedAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvAgentKnowledgeSchema = SchemaFactory.createForClass(CvAgentKnowledge);
CvAgentKnowledgeSchema.index({ userId: 1, ownerEmail: 1 }, { unique: true });
