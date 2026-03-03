import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type StorageRedundancyRunDocument = StorageRedundancyRun & Document;
export type StorageRedundancyOperation = 'sync' | 'verify' | 'repair';

@Schema({ _id: false })
export class StorageRedundancyStatusSnapshot {
  @Prop({ default: '' })
  generatedAt!: string;

  @Prop({ default: '' })
  project!: string;

  @Prop({ default: false })
  redundancyConfigEnabled!: boolean;

  @Prop({ default: false })
  redundancyActive!: boolean;

  @Prop({ default: '' })
  redundancyReason!: string;

  @Prop({ default: 2 })
  redundancyMinDisks!: number;

  @Prop({ default: 0 })
  detectedVolumeCount!: number;

  @Prop({ type: [String], default: [] })
  detectedVolumes!: string[];

  @Prop({ type: Number, default: null })
  hostDiskCount!: number | null;

  @Prop({ type: [String], default: [] })
  hostDisks!: string[];

  @Prop({ default: '' })
  primaryVolume!: string;

  @Prop({ type: [String], default: [] })
  mirrorVolumes!: string[];
}

export const StorageRedundancyStatusSnapshotSchema = SchemaFactory.createForClass(StorageRedundancyStatusSnapshot);

@Schema({ collection: 'security_storage_redundancy_runs' })
export class StorageRedundancyRun {
  @Prop({ required: true, enum: ['sync', 'verify', 'repair'] })
  operation!: StorageRedundancyOperation;

  @Prop({ required: true })
  ok!: boolean;

  @Prop({ required: true, min: 0 })
  exitCode!: number;

  @Prop({ required: true, min: 0 })
  durationMs!: number;

  @Prop({ required: true, maxlength: 100_000 })
  output!: string;

  @Prop({ required: true })
  command!: string;

  @Prop({ required: true, type: Date })
  ranAt!: Date;

  @Prop()
  target?: string;

  @Prop()
  source?: string;

  @Prop({ type: StorageRedundancyStatusSnapshotSchema, required: true })
  statusSnapshot!: StorageRedundancyStatusSnapshot;

  @Prop({ default: '' })
  statusError!: string;
}

export const StorageRedundancyRunSchema = SchemaFactory.createForClass(StorageRedundancyRun);
StorageRedundancyRunSchema.index({ operation: 1, ranAt: -1 });
StorageRedundancyRunSchema.index({ ranAt: -1 });
