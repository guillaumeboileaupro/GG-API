import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type MailHeaderDocument = MailHeader & Document;

@Schema({ timestamps: true })
export class MailHeader {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true })
  mailbox!: string;

  @Prop({ required: true, index: true })
  messageId!: string;

  @Prop({ required: true })
  from!: string;

  @Prop({ required: true })
  to!: string;

  @Prop({ required: true })
  subject!: string;

  @Prop({ required: true })
  date!: Date;
}

export const MailHeaderSchema = SchemaFactory.createForClass(MailHeader);
