import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type CvAgentKnowledgeDocument = HydratedDocument<CvAgentKnowledge>;

@Schema({ collection: 'cv_agent_knowledge', timestamps: true })
export class CvAgentKnowledge {
  @Prop({ type: Types.ObjectId, required: true, unique: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  version!: string;

  @Prop({ type: Object, required: true, default: {} })
  profile!: Record<string, unknown>;

  @Prop({ type: Object, required: true, default: {} })
  criteria!: Record<string, unknown>;

  @Prop({ type: Object, required: true, default: {} })
  memory!: Record<string, unknown>;

  @Prop({ type: Object, required: true, default: {} })
  workflow!: Record<string, unknown>;

  @Prop({ type: [Object], required: true, default: [] })
  historicalReferences!: Array<Record<string, unknown>>;
}

export const CvAgentKnowledgeSchema = SchemaFactory.createForClass(CvAgentKnowledge);
