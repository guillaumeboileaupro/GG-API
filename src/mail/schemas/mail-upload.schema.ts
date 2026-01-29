import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type MailUploadDocument = MailUpload & Document;

@Schema({ timestamps: true })
export class MailUpload {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true })
  filename!: string;

  @Prop({ required: true })
  mimeType!: string;

  @Prop({ default: 0 })
  size!: number;

  @Prop({ required: true })
  path!: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const MailUploadSchema = SchemaFactory.createForClass(MailUpload);
