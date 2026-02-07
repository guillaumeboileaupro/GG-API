import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type GoogleTokenDocument = GoogleToken & Document;

@Schema({ timestamps: true })
export class GoogleToken {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true })
  googleSub!: string;

  @Prop({ required: true })
  email!: string;

  @Prop({ default: '' })
  accessToken!: string;

  @Prop({ default: '' })
  accessTokenEnc!: string;

  @Prop({ default: '' })
  accessTokenIv!: string;

  @Prop({ default: '' })
  accessTokenTag!: string;

  @Prop({ default: 0 })
  expiryDate!: number;

  @Prop({ default: '' })
  refreshTokenEnc!: string;

  @Prop({ default: '' })
  refreshTokenIv!: string;

  @Prop({ default: '' })
  refreshTokenTag!: string;

  @Prop({ default: '' })
  scope!: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const GoogleTokenSchema = SchemaFactory.createForClass(GoogleToken);
