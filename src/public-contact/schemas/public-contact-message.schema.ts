import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type PublicContactMessageDocument = PublicContactMessage & Document;

@Schema({ timestamps: true })
export class PublicContactMessage {
  @Prop({ required: true })
  name!: string;

  @Prop({ required: true })
  email!: string;

  @Prop({ required: true })
  subject!: string;

  @Prop({ required: true })
  message!: string;

  @Prop({ default: '' })
  ip!: string;

  @Prop({ default: '' })
  userAgent!: string;

  @Prop({ default: false })
  delivered!: boolean;

  @Prop({ default: '' })
  deliveryError!: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PublicContactMessageSchema = SchemaFactory.createForClass(PublicContactMessage);
