import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type BirthdayDocument = Birthday & Document;

@Schema({ timestamps: true })
export class Birthday {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  name!: string;

  @Prop({ required: true })
  date!: string; // MM-DD

  @Prop()
  year?: number;

  @Prop()
  relation?: string;

  @Prop()
  notes?: string;

  @Prop({ default: 7 })
  reminderDaysBefore!: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const BirthdaySchema = SchemaFactory.createForClass(Birthday);
BirthdaySchema.index({ userId: 1, date: 1 });
