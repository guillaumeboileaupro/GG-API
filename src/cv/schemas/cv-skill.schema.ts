import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { CvDataSource } from './cv-profile.schema';

export type CvSkillDocument = CvSkill & Document;

@Schema({ timestamps: true, collection: 'cv_skills' })
export class CvSkill {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, default: '' })
  name!: string;

  @Prop({ default: '' })
  level?: string;

  @Prop({ type: String, enum: ['orcid', 'rg', 'linkedin', 'manual'], default: 'manual' })
  source!: CvDataSource;

  @Prop({ default: false })
  hidden!: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvSkillSchema = SchemaFactory.createForClass(CvSkill);
CvSkillSchema.index({ userId: 1, name: 1 });
