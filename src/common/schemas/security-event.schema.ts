import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type SecurityEventDocument = SecurityEvent & Document;

export type SecurityEventSeverity = 'info' | 'warn' | 'alert';

@Schema({ collection: 'security_events' })
export class SecurityEvent {
  @Prop({ required: true, index: true })
  type!: string;

  @Prop({ required: true, enum: ['info', 'warn', 'alert'], index: true })
  severity!: SecurityEventSeverity;

  @Prop({ required: true, type: Date, default: () => new Date(), index: true })
  timestamp!: Date;

  @Prop({ default: '' })
  message!: string;

  @Prop({ default: '' })
  ip!: string;

  @Prop({ default: '' })
  requestId!: string;

  @Prop({ default: '' })
  userId!: string;

  @Prop({ default: '' })
  emailMasked!: string;

  @Prop({ default: '' })
  path!: string;

  @Prop({ default: '' })
  method!: string;

  @Prop({ default: '' })
  userAgent!: string;

  @Prop({ type: Object, default: {} })
  metadata!: Record<string, JsonValue>;
}

export const SecurityEventSchema = SchemaFactory.createForClass(SecurityEvent);
SecurityEventSchema.index({ timestamp: 1 });
SecurityEventSchema.index({ type: 1, ip: 1, timestamp: -1 });
SecurityEventSchema.index({ severity: 1, timestamp: -1 });
