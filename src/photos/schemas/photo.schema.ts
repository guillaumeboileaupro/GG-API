import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type PhotoDocument = Photo & Document;

@Schema({ timestamps: true })
export class Photo {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'FileItem', required: true, index: true })
  fileId!: Types.ObjectId;

  @Prop({ default: '' })
  filename!: string;

  @Prop({ default: '' })
  originalName!: string;

  @Prop({ default: '' })
  mimeType!: string;

  @Prop({ default: 0 })
  size!: number;

  @Prop({ default: '' })
  path!: string;

  @Prop({ default: false })
  isDeleted!: boolean;

  @Prop()
  takenAt?: Date;

  @Prop({ type: Object })
  exif?: Record<string, JsonValue>;

  @Prop()
  width?: number;

  @Prop()
  height?: number;

  @Prop({ default: '' })
  description?: string;

  @Prop({ default: '' })
  locationName?: string;

  @Prop({ default: '' })
  locationCity?: string;

  @Prop({ default: '' })
  locationCountry?: string;

  @Prop({ type: Number, default: null })
  locationLat?: number | null;

  @Prop({ type: Number, default: null })
  locationLng?: number | null;

  @Prop({ default: '' })
  locationPlaceId?: string;

  @Prop({ type: [String], default: [] })
  manualKeywords?: string[];

  @Prop({ default: false })
  isFavorite?: boolean;

  @Prop({
    type: [
      {
        label: { type: String, required: true },
        score: { type: Number, required: true }
      }
    ],
    default: []
  })
  aiKeywords?: Array<{ label: string; score: number }>;

  @Prop({ default: '' })
  aiCaption?: string;

  @Prop({ default: '' })
  aiSource?: string;

  @Prop()
  aiUpdatedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PhotoSchema = SchemaFactory.createForClass(Photo);
