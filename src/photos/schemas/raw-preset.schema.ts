import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import {
  RawDevelopSettingsValues,
  RawDevelopSettingsValuesSchema
} from './raw-develop-settings.schema';

export type RawPresetDocument = RawPreset & Document;

@Schema({ timestamps: true, collection: 'raw_presets' })
export class RawPreset {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  name!: string;

  @Prop({ type: RawDevelopSettingsValuesSchema, default: () => ({}) })
  settings!: RawDevelopSettingsValues;

  createdAt?: Date;
  updatedAt?: Date;
}

export const RawPresetSchema = SchemaFactory.createForClass(RawPreset);
