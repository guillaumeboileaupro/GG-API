import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type CvProfileDocument = CvProfile & Document;

export type CvDataSource = 'orcid' | 'rg' | 'linkedin' | 'manual';

@Schema({ _id: false })
export class CvSectionsVisibility {
  @Prop({ default: true })
  about!: boolean;

  @Prop({ default: true })
  experience!: boolean;

  @Prop({ default: true })
  publications!: boolean;

  @Prop({ default: true })
  education!: boolean;

  @Prop({ default: true })
  skills!: boolean;

  @Prop({ default: false })
  contact!: boolean;
}

export const CvSectionsVisibilitySchema = SchemaFactory.createForClass(CvSectionsVisibility);

@Schema({ _id: false })
export class CvSourceSettings {
  @Prop({ default: true })
  orcid!: boolean;

  @Prop({ default: false })
  linkedin!: boolean;

  @Prop({ default: false })
  researchgate!: boolean;
}

export const CvSourceSettingsSchema = SchemaFactory.createForClass(CvSourceSettings);

@Schema({ _id: false })
export class CvProfileLinks {
  @Prop({ default: '' })
  orcidId?: string;

  @Prop({ default: '' })
  orcidUrl?: string;

  @Prop({ default: '' })
  linkedinUrl?: string;

  @Prop({ default: '' })
  researchGateUrl?: string;

  @Prop({ default: '' })
  githubUrl?: string;

  @Prop({ default: '' })
  email?: string;
}

export const CvProfileLinksSchema = SchemaFactory.createForClass(CvProfileLinks);

@Schema({ _id: false })
export class CvFieldSources {
  @Prop({ type: String, enum: ['orcid', 'rg', 'linkedin', 'manual'], default: 'manual' })
  fullName!: CvDataSource;

  @Prop({ type: String, enum: ['orcid', 'rg', 'linkedin', 'manual'], default: 'manual' })
  headline!: CvDataSource;

  @Prop({ type: String, enum: ['orcid', 'rg', 'linkedin', 'manual'], default: 'manual' })
  affiliation!: CvDataSource;

  @Prop({ type: String, enum: ['orcid', 'rg', 'linkedin', 'manual'], default: 'manual' })
  bio!: CvDataSource;
}

export const CvFieldSourcesSchema = SchemaFactory.createForClass(CvFieldSources);

@Schema({ timestamps: true, collection: 'cv_profiles' })
export class CvProfile {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, unique: true, index: true, lowercase: true, trim: true })
  slug!: string;

  @Prop({ default: false })
  isPublic!: boolean;

  @Prop({ default: '' })
  fullName!: string;

  @Prop({ default: '' })
  headline?: string;

  @Prop({ default: '' })
  affiliation?: string;

  @Prop({ default: '' })
  bio?: string;

  @Prop({ default: 'en' })
  language!: string;

  @Prop({ type: CvSectionsVisibilitySchema, default: {} })
  sectionsVisibility!: CvSectionsVisibility;

  @Prop({ type: CvSourceSettingsSchema, default: {} })
  sourceSettings!: CvSourceSettings;

  @Prop({ type: CvProfileLinksSchema, default: {} })
  links!: CvProfileLinks;

  @Prop({ type: CvFieldSourcesSchema, default: {} })
  fieldSources!: CvFieldSources;

  @Prop({ type: Object, default: null })
  helperProfile?: Record<string, JsonValue> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvProfileSchema = SchemaFactory.createForClass(CvProfile);
CvProfileSchema.index({ userId: 1 }, { unique: true });
CvProfileSchema.index({ slug: 1 }, { unique: true });
