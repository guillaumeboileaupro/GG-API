import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type NoteLinkDocument = NoteLink & Document;

@Schema({ timestamps: true, collection: 'note_links' })
export class NoteLink {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  fromPageId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  toPageId!: Types.ObjectId;

  createdAt?: Date;
}

export const NoteLinkSchema = SchemaFactory.createForClass(NoteLink);
NoteLinkSchema.index({ userId: 1, fromPageId: 1, toPageId: 1 }, { unique: true });
NoteLinkSchema.index({ userId: 1, toPageId: 1 });
