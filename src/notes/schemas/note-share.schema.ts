import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type NoteShareDocument = NoteShare & Document;
export type NoteShareVisibility = 'private' | 'public' | 'link';

@Schema({ timestamps: true })
export class NoteShare {
  @Prop({ type: Types.ObjectId, required: true })
  ownerUserId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  noteId!: Types.ObjectId;

  @Prop({ required: true, unique: true })
  token!: string;

  @Prop({ default: 'link' })
  visibility!: NoteShareVisibility;

  @Prop({ type: Date, default: null })
  expiresAt?: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const NoteShareSchema = SchemaFactory.createForClass(NoteShare);
NoteShareSchema.index({ token: 1 }, { unique: true });
