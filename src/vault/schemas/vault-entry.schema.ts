import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type VaultEntryDocument = VaultEntry & Document;

@Schema({ timestamps: true })
export class VaultEntry {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ default: '', trim: true })
  title!: string;

  @Prop({ default: '', trim: true })
  username!: string;

  @Prop({ default: '', trim: true })
  uri?: string;

  @Prop({ default: '' })
  titleEnc?: string;

  @Prop({ default: '' })
  titleIv?: string;

  @Prop({ default: '' })
  titleTag?: string;

  @Prop({ default: '' })
  usernameEnc?: string;

  @Prop({ default: '' })
  usernameIv?: string;

  @Prop({ default: '' })
  usernameTag?: string;

  @Prop({ default: '' })
  uriEnc?: string;

  @Prop({ default: '' })
  uriIv?: string;

  @Prop({ default: '' })
  uriTag?: string;

  @Prop({ required: true })
  passwordEnc!: string;

  @Prop({ required: true })
  passwordIv!: string;

  @Prop({ required: true })
  passwordTag!: string;

  @Prop({ default: '' })
  notesEnc?: string;

  @Prop({ default: '' })
  notesIv?: string;

  @Prop({ default: '' })
  notesTag?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const VaultEntrySchema = SchemaFactory.createForClass(VaultEntry);
VaultEntrySchema.index({ userId: 1, updatedAt: -1 });
