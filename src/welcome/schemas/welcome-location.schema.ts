import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type WelcomeLocationDocument = WelcomeLocation & Document;

@Schema({ timestamps: true })
export class WelcomeLocation {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true })
  name!: string;

  @Prop({ required: true })
  lat!: number;

  @Prop({ required: true })
  lon!: number;

  @Prop({ default: '' })
  country?: string;

  @Prop({ default: '' })
  timezone?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const WelcomeLocationSchema = SchemaFactory.createForClass(WelcomeLocation);
