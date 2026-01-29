import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type MembershipDocument = Membership & Document;

@Schema({ timestamps: true })
export class Membership {
  @Prop({ type: Types.ObjectId, ref: 'Group', required: true, index: true })
  groupId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, enum: ['member', 'manager'], default: 'member' })
  role!: 'member' | 'manager';
}

export const MembershipSchema = SchemaFactory.createForClass(Membership);
MembershipSchema.index({ groupId: 1, userId: 1 }, { unique: true });
