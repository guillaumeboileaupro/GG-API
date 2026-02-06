import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type MailAccountDocument = MailAccount & Document;

@Schema({ timestamps: true })
export class MailAccount {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true })
  provider!: 'gmail' | 'imap';

  @Prop({ required: true })
  label!: string;

  @Prop({ required: true })
  email!: string;

  @Prop({ default: false })
  isDefault?: boolean;

  @Prop()
  googleSub?: string;

  @Prop()
  imapHost?: string;

  @Prop()
  imapPort?: number;

  @Prop({ default: true })
  imapSecure?: boolean;

  @Prop()
  smtpHost?: string;

  @Prop()
  smtpPort?: number;

  @Prop({ default: true })
  smtpSecure?: boolean;

  @Prop()
  username?: string;

  @Prop()
  smtpUsername?: string;

  @Prop({ default: '' })
  passwordEnc?: string;

  @Prop({ default: '' })
  passwordIv?: string;

  @Prop({ default: '' })
  passwordTag?: string;

  @Prop({ default: '' })
  smtpPasswordEnc?: string;

  @Prop({ default: '' })
  smtpPasswordIv?: string;

  @Prop({ default: '' })
  smtpPasswordTag?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const MailAccountSchema = SchemaFactory.createForClass(MailAccount);
