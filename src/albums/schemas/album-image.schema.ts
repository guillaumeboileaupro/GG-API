import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AlbumImageDocument = AlbumImage & Document;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class AlbumImage {
  @Prop({ type: Types.ObjectId, ref: 'Album', required: true, index: true })
  albumId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Photo', required: true, index: true })
  imageId!: Types.ObjectId;

  @Prop({ default: 0 })
  order!: number;

  createdAt?: Date;
}

export const AlbumImageSchema = SchemaFactory.createForClass(AlbumImage);
AlbumImageSchema.index({ albumId: 1, imageId: 1 }, { unique: true });
