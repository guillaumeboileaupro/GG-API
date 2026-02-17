import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { CvDataSource } from './cv-profile.schema';

export type CvEducationDocument = CvEducation & Document;

@Schema({ timestamps: true, collection: 'cv_education' })
export class CvEducation {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, default: '' })
  degree!: string;

  @Prop({ default: '' })
  institution!: string;

  @Prop({ default: '' })
  year?: string;

  @Prop({ default: '' })
  logoUrl?: string;

  @Prop({ type: String, enum: ['orcid', 'rg', 'linkedin', 'manual'], default: 'manual' })
  source!: CvDataSource;

  @Prop({ default: false })
  hidden!: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvEducationSchema = SchemaFactory.createForClass(CvEducation);
CvEducationSchema.index({ userId: 1, createdAt: -1 });
