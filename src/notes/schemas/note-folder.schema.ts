import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type NoteFolderDocument = NoteFolder & Document;

@Schema({ timestamps: true })
export class NoteFolder {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  name!: string;

  @Prop({ default: 0 })
  order!: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const NoteFolderSchema = SchemaFactory.createForClass(NoteFolder);
NoteFolderSchema.index({ userId: 1, name: 1 }, { unique: true });
