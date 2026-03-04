import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type NoteTemplateDocument = NoteTemplate & Document;

@Schema({ timestamps: true, collection: 'note_templates' })
export class NoteTemplate {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  name!: string;

  @Prop({ type: Object, required: true })
  pageSkeleton!: Record<string, JsonValue>;

  createdAt?: Date;
  updatedAt?: Date;
}

export const NoteTemplateSchema = SchemaFactory.createForClass(NoteTemplate);
NoteTemplateSchema.index({ userId: 1, name: 1 });
