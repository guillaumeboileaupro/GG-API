import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type ShareDocument = Share & Document;

@Schema({ timestamps: true })
export class Share {
  @Prop({ required: true, index: true, unique: true })
  token!: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true })
  targetType!: 'file' | 'photo';

  @Prop({ type: Types.ObjectId, required: true })
  targetId!: Types.ObjectId;

  @Prop({ default: true })
  isPublic!: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ShareSchema = SchemaFactory.createForClass(Share);
