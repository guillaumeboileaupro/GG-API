import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AlbumDocument = Album & Document;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class Album {
  @Prop({ required: true })
  name!: string;

  @Prop({ default: '' })
  description?: string;

  @Prop({ type: Types.ObjectId, ref: 'Photo', default: null })
  coverImageId?: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  createdAt?: Date;
}

export const AlbumSchema = SchemaFactory.createForClass(Album);
