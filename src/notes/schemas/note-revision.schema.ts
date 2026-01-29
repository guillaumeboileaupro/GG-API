import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type NoteRevisionDocument = NoteRevision & Document;

@Schema({ timestamps: true })
export class NoteRevision {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  noteId!: Types.ObjectId;

  @Prop({ default: '' })
  title!: string;

  @Prop({ default: '' })
  content!: string;

  createdAt?: Date;
}

export const NoteRevisionSchema = SchemaFactory.createForClass(NoteRevision);
NoteRevisionSchema.index({ userId: 1, noteId: 1, createdAt: -1 });
