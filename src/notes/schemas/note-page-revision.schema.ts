import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type NotePageRevisionDocument = NotePageRevision & Document;

@Schema({ timestamps: true, collection: 'note_page_revisions' })
export class NotePageRevision {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  pageId!: Types.ObjectId;

  @Prop({ type: Object, required: true })
  snapshot!: Record<string, JsonValue>;

  createdAt?: Date;
}

export const NotePageRevisionSchema = SchemaFactory.createForClass(NotePageRevision);
NotePageRevisionSchema.index({ userId: 1, pageId: 1, createdAt: -1 });
