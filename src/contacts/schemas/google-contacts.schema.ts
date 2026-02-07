import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type GoogleContactsIntegrationDocument = GoogleContactsIntegration & Document;

@Schema({ timestamps: true })
export class GoogleContactsIntegration {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true })
  googleSub!: string;

  @Prop({ required: true })
  email!: string;

  @Prop({ default: '' })
  accessTokenEnc!: string;

  @Prop({ default: '' })
  accessTokenIv!: string;

  @Prop({ default: '' })
  accessTokenTag!: string;

  @Prop({ default: '' })
  refreshTokenEnc!: string;

  @Prop({ default: '' })
  refreshTokenIv!: string;

  @Prop({ default: '' })
  refreshTokenTag!: string;

  @Prop({ default: 0 })
  expiryDate!: number;

  @Prop({ default: '' })
  scope!: string;

  @Prop({ type: Date, default: null })
  lastSyncedAt?: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const GoogleContactsIntegrationSchema = SchemaFactory.createForClass(GoogleContactsIntegration);
GoogleContactsIntegrationSchema.index({ ownerId: 1, googleSub: 1 }, { unique: true });
