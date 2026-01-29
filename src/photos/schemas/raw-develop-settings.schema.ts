import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type RawDevelopSettingsDocument = RawDevelopSettings & Document;

@Schema({ _id: false })
export class RawDevelopSettingsValues {
  @Prop({ default: 0 })
  exposure!: number;

  @Prop({ default: 0 })
  contrast!: number;

  @Prop({ default: 0 })
  highlights!: number;

  @Prop({ default: 0 })
  shadows!: number;

  @Prop({ default: 0 })
  whites!: number;

  @Prop({ default: 0 })
  blacks!: number;

  @Prop({ default: 0 })
  temperature!: number;

  @Prop({ default: 0 })
  tint!: number;

  @Prop({ default: 0 })
  vibrance!: number;

  @Prop({ default: 0 })
  saturation!: number;

  @Prop({ default: 0 })
  sharpening!: number;

  @Prop({ default: 0 })
  noiseReduction!: number;

  @Prop({ default: false })
  lensCorrection!: boolean;

  @Prop({ default: 'standard', enum: ['standard', 'portrait', 'landscape'] })
  profile!: string;
}

export const RawDevelopSettingsValuesSchema = SchemaFactory.createForClass(
  RawDevelopSettingsValues
);

@Schema({ timestamps: true, collection: 'raw_develop_settings' })
export class RawDevelopSettings {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, index: true })
  assetId!: string;

  @Prop({ type: RawDevelopSettingsValuesSchema, default: () => ({}) })
  settings!: RawDevelopSettingsValues;

  createdAt?: Date;
  updatedAt?: Date;
}

export const RawDevelopSettingsSchema = SchemaFactory.createForClass(RawDevelopSettings);
RawDevelopSettingsSchema.index({ userId: 1, assetId: 1 }, { unique: true });
