import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type CvAgentSourceDocument = HydratedDocument<CvAgentSource>;
export type CvAgentSourceKind =
  | 'profile'
  | 'historical_cv'
  | 'template'
  | 'behavior'
  | 'documentation'
  | 'test'
  | 'other';

@Schema({ collection: 'cv_agent_sources', timestamps: true })
export class CvAgentSource {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, trim: true })
  repository!: string;

  @Prop({ required: true, trim: true })
  branch!: string;

  @Prop({ required: true, trim: true, index: true })
  commitSha!: string;

  @Prop({ required: true, trim: true })
  path!: string;

  @Prop({ required: true, trim: true, index: true })
  kind!: CvAgentSourceKind;

  @Prop({ required: true })
  content!: string;

  @Prop({ required: true, trim: true })
  checksum!: string;

  @Prop({ type: Object, default: {} })
  metadata!: Record<string, unknown>;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvAgentSourceSchema = SchemaFactory.createForClass(CvAgentSource);
CvAgentSourceSchema.index({ userId: 1, path: 1 }, { unique: true });
CvAgentSourceSchema.index({ userId: 1, kind: 1, updatedAt: -1 });
