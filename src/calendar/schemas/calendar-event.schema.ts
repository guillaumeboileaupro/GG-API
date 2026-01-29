import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type CalendarEventDocument = CalendarEvent & Document;

export type CalendarEventVisibility = 'private' | 'shared';
export type CalendarRecurrenceFreq = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface CalendarAttendee {
  email?: string;
  name?: string;
}

export interface CalendarRecurrence {
  freq: CalendarRecurrenceFreq;
  interval?: number;
  byWeekday?: number[];
  until?: Date;
  count?: number;
}

@Schema({ timestamps: true })
export class CalendarEvent {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  title!: string;

  @Prop()
  description?: string;

  @Prop()
  location?: string;

  @Prop({ required: true })
  startAt!: Date;

  @Prop({ required: true })
  endAt!: Date;

  @Prop({ default: false })
  allDay!: boolean;

  @Prop({ default: 'local' })
  timezone!: string;

  @Prop()
  colorTag?: string;

  @Prop({ default: 'private' })
  visibility!: CalendarEventVisibility;

  @Prop({ type: [{ email: String, name: String }], default: [] })
  attendees?: CalendarAttendee[];

  @Prop({ type: [Number], default: [30] })
  reminders!: number[];

  @Prop({
    type: {
      freq: { type: String, default: 'none' },
      interval: { type: Number, default: 1 },
      byWeekday: { type: [Number] },
      until: { type: Date },
      count: { type: Number }
    },
    default: { freq: 'none', interval: 1 }
  })
  recurrence!: CalendarRecurrence;

  @Prop()
  notes?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CalendarEventSchema = SchemaFactory.createForClass(CalendarEvent);
CalendarEventSchema.index({ userId: 1, startAt: 1 });
CalendarEventSchema.index({ userId: 1, endAt: 1 });
