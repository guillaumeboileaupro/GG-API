import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type ContactDocument = Contact & Document;

@Schema({ _id: false })
export class ContactValue {
  @Prop({ required: true })
  value!: string;

  @Prop()
  label?: string;
}

export const ContactValueSchema = SchemaFactory.createForClass(ContactValue);

@Schema({ timestamps: true })
export class Contact {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ default: '' })
  firstName?: string;

  @Prop({ default: '' })
  lastName?: string;

  @Prop({ default: '' })
  displayName!: string;

  @Prop({ type: [ContactValueSchema], default: [] })
  emails!: ContactValue[];

  @Prop({ type: [ContactValueSchema], default: [] })
  phones!: ContactValue[];

  @Prop({ default: '' })
  company?: string;

  @Prop({ default: '' })
  address?: string;

  @Prop({ default: '' })
  notes?: string;

  @Prop({ type: [String], default: [] })
  tags!: string[];

  @Prop({ default: 'local' })
  source!: 'local' | 'google';

  @Prop({ type: String, default: null })
  googleResourceName?: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ContactSchema = SchemaFactory.createForClass(Contact);
ContactSchema.index({ ownerId: 1, displayName: 1 });
ContactSchema.index({ ownerId: 1, googleResourceName: 1 });
