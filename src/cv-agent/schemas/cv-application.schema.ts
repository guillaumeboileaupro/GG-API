import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type CvApplicationDocument = CvApplication & Document;
export type CvApplicationStatus = 'draft' | 'generated' | 'reviewed' | 'sent' | 'archived';
export type CvAgentEngine = 'local' | 'llm';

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

@Schema({ timestamps: true, collection: 'cv_applications' })
export class CvApplication {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, trim: true })
  company!: string;

  @Prop({ required: true, trim: true })
  role!: string;

  @Prop({ default: '', trim: true })
  offerUrl?: string;

  @Prop({ required: true })
  offerText!: string;

  @Prop({ default: 'fr', trim: true })
  language!: string;

  @Prop({
    type: String,
    enum: ['draft', 'generated', 'reviewed', 'sent', 'archived'],
    default: 'generated',
    index: true
  })
  status!: CvApplicationStatus;

  @Prop({ type: String, enum: ['local', 'llm'], default: 'llm' })
  engine!: CvAgentEngine;

  @Prop({ default: '' })
  model?: string;

  @Prop({ type: Object, required: true })
  analysis!: CvAgentAnalysis;

  @Prop({ type: Object, required: true })
  targetedCv!: CvAgentTargetedCv;

  @Prop({ default: '' })
  coverLetter!: string;

  @Prop({ required: true })
  cvTex!: string;

  @Prop({ required: true })
  letterTex!: string;

  @Prop({ default: 'AltaCV' })
  templateName!: string;

  @Prop({ default: '' })
  notes?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvApplicationSchema = SchemaFactory.createForClass(CvApplication);
CvApplicationSchema.index({ userId: 1, updatedAt: -1 });
