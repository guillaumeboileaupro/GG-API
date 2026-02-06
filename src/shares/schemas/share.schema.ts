import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { ShareTargetType } from '../dto/create-share.dto';

export type ShareDocument = Share & Document;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class Share {
  @Prop({ required: true, index: true, unique: true })
  token!: string;

  @Prop({ required: true, enum: ShareTargetType })
  targetType!: ShareTargetType;

  @Prop({ type: String, required: true })
  targetId!: string;

  @Prop({ type: Date, default: null })
  expiresAt?: Date | null;

  @Prop({ type: Date, default: null })
  revokedAt?: Date | null;

  createdAt?: Date;
}

export const ShareSchema = SchemaFactory.createForClass(Share);
ShareSchema.index({ token: 1 }, { unique: true });
ShareSchema.index({ targetType: 1, targetId: 1 }, { unique: true });
ShareSchema.index({ expiresAt: 1 });
ShareSchema.index({ revokedAt: 1 });
