import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type NotePageDocument = NotePage & Document;

@Schema({ timestamps: true, collection: 'note_pages' })
export class NotePage {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, default: null, index: true })
  parentId?: Types.ObjectId | null;

  @Prop({ default: 'Sans titre' })
  title!: string;

  @Prop({ type: String, default: null })
  icon?: string | null;

  @Prop({ type: String, default: null })
  coverUrl?: string | null;

  @Prop({ default: false })
  isFavorite!: boolean;

  @Prop({ default: false })
  isArchived!: boolean;

  @Prop({ type: Date, default: null })
  deletedAt?: Date | null;

  @Prop({ type: Date, default: null })
  lastOpenedAt?: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const NotePageSchema = SchemaFactory.createForClass(NotePage);
NotePageSchema.index({ userId: 1, updatedAt: -1 });
NotePageSchema.index({ userId: 1, parentId: 1 });
NotePageSchema.index({ title: 'text' });
