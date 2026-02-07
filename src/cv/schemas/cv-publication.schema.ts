import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { CvDataSource } from './cv-profile.schema';

export type CvPublicationDocument = CvPublication & Document;

@Schema({ timestamps: true, collection: 'cv_publications' })
export class CvPublication {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, default: '' })
  title!: string;

  @Prop({ default: '' })
  venue?: string;

  @Prop({ default: '' })
  year?: string;

  @Prop({ default: '' })
  doi?: string;

  @Prop({ default: '' })
  url?: string;

  @Prop({ type: String, enum: ['orcid', 'rg', 'linkedin', 'manual'], default: 'manual' })
  source!: CvDataSource;

  @Prop({ default: false })
  hidden!: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvPublicationSchema = SchemaFactory.createForClass(CvPublication);
CvPublicationSchema.index({ userId: 1, createdAt: -1 });
CvPublicationSchema.index({ userId: 1, doi: 1 });
