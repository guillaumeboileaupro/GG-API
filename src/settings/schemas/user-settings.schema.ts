import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type UserSettingsDocument = UserSettings & Document;

@Schema({ timestamps: true, collection: 'user_settings' })
export class UserSettings {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true, index: true })
  userId!: Types.ObjectId;

  @Prop({
    type: {
      theme: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
      denseMode: { type: Boolean, default: false },
      reduceMotion: { type: Boolean, default: false }
    },
    default: {}
  })
  appearance!: {
    theme: 'light' | 'dark' | 'system';
    denseMode: boolean;
    reduceMotion: boolean;
  };

  @Prop({
    type: {
      language: { type: String, default: 'fr' },
      timezone: { type: String, default: 'local' },
      dateFormat: { type: String, enum: ['auto', 'DMY', 'MDY'], default: 'auto' },
      timeFormat: { type: String, enum: ['24h', '12h'], default: '24h' }
    },
    default: {}
  })
  locale!: {
    language: string;
    timezone: string;
    dateFormat: 'auto' | 'DMY' | 'MDY';
    timeFormat: '24h' | '12h';
  };

  @Prop({
    type: {
      emailEnabled: { type: Boolean, default: true },
      systemEnabled: { type: Boolean, default: true },
      calendarReminders: { type: Boolean, default: true },
      shareAlerts: { type: Boolean, default: true }
    },
    default: {}
  })
  notifications!: {
    emailEnabled: boolean;
    systemEnabled: boolean;
    calendarReminders: boolean;
    shareAlerts: boolean;
  };

  @Prop({
    type: {
      accountVisibility: { type: String, enum: ['private', 'public'], default: 'private' },
      allowLinkSharing: { type: Boolean, default: true },
      allowPublicIndexing: { type: Boolean, default: false }
    },
    default: {}
  })
  privacy!: {
    accountVisibility: 'private' | 'public';
    allowLinkSharing: boolean;
    allowPublicIndexing: boolean;
  };

  @Prop({
    type: {
      twoFactorEnabled: { type: Boolean, default: false }
    },
    default: {}
  })
  security!: {
    twoFactorEnabled: boolean;
  };

  @Prop({
    type: {
      telemetryEnabled: { type: Boolean, default: false }
    },
    default: {}
  })
  advanced!: {
    telemetryEnabled: boolean;
  };
}

export const UserSettingsSchema = SchemaFactory.createForClass(UserSettings);
UserSettingsSchema.index({ userId: 1 }, { unique: true });
