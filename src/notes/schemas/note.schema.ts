import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type NoteDocument = Note & Document;
export type NoteContentType = 'plain' | 'markdown';

@Schema({ timestamps: true })
export class Note {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ default: '' })
  title!: string;

  @Prop({ default: '' })
  content!: string;

  @Prop({ default: 'markdown' })
  contentType!: NoteContentType;

  @Prop({ type: [String], default: [] })
  tags!: string[];

  @Prop({ type: Types.ObjectId, default: null })
  folderId?: Types.ObjectId | null;

  @Prop({ default: false })
  isPinned!: boolean;

  @Prop({ default: false })
  isFavorite!: boolean;

  @Prop({ default: false })
  isArchived!: boolean;

  @Prop({ type: Date, default: null })
  deletedAt?: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const NoteSchema = SchemaFactory.createForClass(Note);
NoteSchema.index({ userId: 1, updatedAt: -1 });
NoteSchema.index({ userId: 1, isPinned: -1, updatedAt: -1 });
NoteSchema.index({ title: 'text', content: 'text' });
