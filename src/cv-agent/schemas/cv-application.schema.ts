import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type CvApplicationDocument = CvApplication & Document;
export type CvApplicationStatus = 'draft' | 'generated' | 'reviewed' | 'sent' | 'archived';

export type CvAgentAnalysis = {
  keywords: string[];
  requiredSkills: string[];
  strengths: string[];
  gaps: string[];
  recommendations: string[];
};

export type CvAgentExperience = {
  company: string;
  role: string;
  startDate?: string;
  endDate?: string | null;
  location?: string;
  bullets: string[];
};

export type CvAgentTargetedCv = {
  title: string;
  summary: string;
  skills: string[];
  experiences: CvAgentExperience[];
};

export type CvAgentQuestion = {
  source: 'deterministic' | 'llm';
  questionId?: number;
  question: string;
  rationale: string;
  requirement?: string;
};

@Schema({ timestamps: true, collection: 'cv_applications' })
export class CvApplication {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, index: true })
  agentRunId!: string;

  @Prop({ required: true, trim: true })
  company!: string;

  @Prop({ required: true, trim: true })
  role!: string;

  @Prop({ default: '', trim: true })
  offerUrl?: string;

  @Prop({ required: true })
  offerText!: string;

  @Prop({ default: 'fr', trim: true })
  cvLang!: string;

  @Prop({ default: 'fr', trim: true })
  letterLang!: string;

  @Prop({ default: true })
  includeLetter!: boolean;

  @Prop({ default: '', trim: true })
  selector!: string;

  @Prop({ default: 'auto', trim: true })
  variant!: string;

  @Prop({
    type: String,
    enum: ['draft', 'generated', 'reviewed', 'sent', 'archived'],
    default: 'draft',
    index: true
  })
  status!: CvApplicationStatus;

  @Prop({ default: '' })
  llmModel?: string;

  @Prop({ type: Object, required: true })
  analysis!: CvAgentAnalysis;

  @Prop({ type: Object, required: true })
  targetedCv!: CvAgentTargetedCv;

  @Prop({ type: [Object], default: [] })
  questions!: CvAgentQuestion[];

  @Prop({ default: '' })
  coverLetter!: string;

  @Prop({ default: '' })
  cvTex?: string;

  @Prop({ default: '' })
  letterTex?: string;

  @Prop({ default: 'AltaCV' })
  templateName!: string;

  @Prop({ default: false })
  cvDownloadReady!: boolean;

  @Prop({ default: false })
  letterDownloadReady!: boolean;

  @Prop({ type: Object, default: {} })
  agentSnapshot!: Record<string, unknown>;

  @Prop({ default: '' })
  notes?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvApplicationSchema = SchemaFactory.createForClass(CvApplication);
CvApplicationSchema.index({ userId: 1, updatedAt: -1 });
CvApplicationSchema.index({ userId: 1, agentRunId: 1 }, { unique: true });
