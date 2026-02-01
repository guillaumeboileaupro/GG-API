import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type ShareDocument = Share & Document;

@Schema({ timestamps: true })
export class Share {
  @Prop({ required: true, index: true, unique: true })
  token!: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerUserId!: Types.ObjectId;

  @Prop({ required: true })
  targetType!: 'asset' | 'album' | 'note' | 'note_page' | 'cv' | 'calendar_event';

  @Prop({ type: String, required: true })
  targetId!: string;

  @Prop({ default: 'link' })
  visibility!: 'link' | 'private';

  @Prop()
  expiresAt?: Date | null;

  @Prop()
  revokedAt?: Date | null;

  @Prop({ default: true })
  allowDownload!: boolean;

  @Prop({ default: true })
  allowPreview!: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ShareSchema = SchemaFactory.createForClass(Share);
ShareSchema.index({ token: 1 }, { unique: true });
ShareSchema.index({ ownerUserId: 1, createdAt: -1 });
ShareSchema.index({ expiresAt: 1 });
ShareSchema.index({ revokedAt: 1 });
