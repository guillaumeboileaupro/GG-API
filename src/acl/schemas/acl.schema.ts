import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AclDocument = AclEntry & Document;

@Schema({ timestamps: true })
export class AclEntry {
  @Prop({ required: true })
  resourceType!: string;

  @Prop({ required: true })
  resourceId!: string;

  @Prop({ required: true })
  subjectType!: string;

  @Prop()
  subjectId?: string;

  @Prop({ required: true })
  permission!: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  createdBy!: Types.ObjectId;

  createdAt?: Date;
  updatedAt?: Date;
}

export const AclSchema = SchemaFactory.createForClass(AclEntry);
