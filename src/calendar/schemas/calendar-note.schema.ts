import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type CalendarNoteDocument = CalendarNote & Document;

@Schema({ timestamps: true })
export class CalendarNote {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  title!: string;

  @Prop({ required: true })
  content!: string;

  @Prop({ default: false })
  pinned!: boolean;

  @Prop()
  relatedDate?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CalendarNoteSchema = SchemaFactory.createForClass(CalendarNote);
CalendarNoteSchema.index({ userId: 1, relatedDate: 1 });
