import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type UserDocument = User & Document;

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string;

  @Prop({ required: true })
  passwordHash!: string;

  @Prop({ required: true })
  displayName!: string;

  @Prop({ unique: true, sparse: true, trim: true })
  username?: string;

  @Prop()
  bio?: string;

  @Prop()
  avatarUrl?: string;

  @Prop()
  avatarAssetId?: string;

  @Prop({ required: true, enum: ['user', 'admin'], default: 'user' })
  role!: 'user' | 'admin'; 

  @Prop({ type: [Types.ObjectId], ref: 'Group', default: [] })
  groupIds!: Types.ObjectId[];

  @Prop({ default: true })
  isActive!: boolean;

  @Prop({ type: Object, default: {} })
  featureFlags?: Record<string, boolean>;
  
  @Prop()
  firstName?: string;

  @Prop()
  lastName?: string;

  @Prop()
  phone?: string;

  @Prop()
  resetTokenHash?: string;

  @Prop()
  resetTokenExpiresAt?: Date;

  @Prop()
  resetCodeHash?: string;

  @Prop()
  resetCodeExpiresAt?: Date;

  @Prop()
  lastLoginAt?: Date;

  @Prop({ default: false })
  mfaEnabled!: boolean;

  @Prop()
  mfaSecretEnc?: string;

  @Prop()
  mfaSecretIv?: string;

  @Prop()
  mfaSecretTag?: string;

  @Prop()
  createdAt?: Date;

  @Prop()
  updatedAt?: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ email: 1 }, { unique: true });
UserSchema.index({ username: 1 }, { unique: true, sparse: true });
