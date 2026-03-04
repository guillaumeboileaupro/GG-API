import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type NoteBlockDocument = NoteBlock & Document;

export type NoteBlockType =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bulleted_list'
  | 'numbered_list'
  | 'todo'
  | 'quote'
  | 'code'
  | 'divider'
  | 'callout'
  | 'toggle'
  | 'image'
  | 'file'
  | 'embed';

@Schema({ timestamps: true, collection: 'note_blocks' })
export class NoteBlock {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  pageId!: Types.ObjectId;

  @Prop({ required: true })
  type!: NoteBlockType;

  @Prop({ required: true, default: 0 })
  order!: number;

  @Prop({ type: Types.ObjectId, default: null })
  parentBlockId?: Types.ObjectId | null;

  @Prop({ type: Object, default: {} })
  props!: Record<string, JsonValue>;

  @Prop({ type: String, default: '' })
  text!: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const NoteBlockSchema = SchemaFactory.createForClass(NoteBlock);
NoteBlockSchema.index({ userId: 1, pageId: 1, order: 1 });
NoteBlockSchema.index({ text: 'text' });
