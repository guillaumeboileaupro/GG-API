import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { CvDataSource } from './cv-profile.schema';

export type CvExperienceDocument = CvExperience & Document;

@Schema({ timestamps: true, collection: 'cv_experiences' })
export class CvExperience {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, default: '' })
  title!: string;

  @Prop({ default: '' })
  organization!: string;

  @Prop({ default: '' })
  startDate?: string;

  @Prop({ default: '' })
  endDate?: string;

  @Prop({ default: '' })
  description?: string;

  @Prop({ default: '' })
  logoUrl?: string;

  @Prop({ type: String, enum: ['orcid', 'rg', 'linkedin', 'manual'], default: 'manual' })
  source!: CvDataSource;

  @Prop({ default: false })
  hidden!: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvExperienceSchema = SchemaFactory.createForClass(CvExperience);
CvExperienceSchema.index({ userId: 1, createdAt: -1 });
