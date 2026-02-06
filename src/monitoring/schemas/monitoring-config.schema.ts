import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type MonitoringConfigDocument = MonitoringConfig & Document;

export type MonitoringPortProtocol = 'TCP' | 'UDP';
export type MonitoringPortScope = 'LAN' | 'WAN';

@Schema({ _id: false })
export class MonitoringPort {
  @Prop({ required: true })
  id!: string;

  @Prop({ required: true })
  name!: string;

  @Prop({ default: '' })
  description?: string;

  @Prop({ required: true, min: 1, max: 65535 })
  port!: number;

  @Prop({ required: true, enum: ['TCP', 'UDP'] })
  protocol!: MonitoringPortProtocol;

  @Prop({ required: true })
  open!: boolean;

  @Prop({ required: true, enum: ['LAN', 'WAN'] })
  scope!: MonitoringPortScope;
}

export const MonitoringPortSchema = SchemaFactory.createForClass(MonitoringPort);

@Schema({ timestamps: true })
export class MonitoringConfig {
  @Prop({ required: true, unique: true })
  key!: string;

  @Prop({ type: [MonitoringPortSchema], default: [] })
  ports!: MonitoringPort[];

  createdAt?: Date;
  updatedAt?: Date;
}

export const MonitoringConfigSchema = SchemaFactory.createForClass(MonitoringConfig);
