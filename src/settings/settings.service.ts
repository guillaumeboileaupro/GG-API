import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PatchSettingsDto } from './dto/settings.dto';
import { UserSettings, UserSettingsDocument } from './schemas/user-settings.schema';

const defaultSettings = {
  appearance: { theme: 'system', denseMode: false, reduceMotion: false },
  locale: { language: 'fr', timezone: 'local', dateFormat: 'auto', timeFormat: '24h' },
  notifications: { emailEnabled: true, systemEnabled: true, calendarReminders: true, shareAlerts: true },
  privacy: { accountVisibility: 'private', allowLinkSharing: true, allowPublicIndexing: false },
  security: { twoFactorEnabled: false },
  advanced: { telemetryEnabled: false }
};

@Injectable()
export class SettingsService {
  constructor(@InjectModel(UserSettings.name) private readonly settingsModel: Model<UserSettingsDocument>) {}

  async getOrCreateDefaults(userId: string) {
    const existing = await this.settingsModel.findOne({ userId: new Types.ObjectId(userId) }).exec();
    if (existing) return existing;
    const created = await this.settingsModel.create({ userId: new Types.ObjectId(userId), ...defaultSettings });
    return created;
  }

  async patchSettings(userId: string, patch: PatchSettingsDto) {
    const current = await this.getOrCreateDefaults(userId);
    const next = {
      appearance: { ...current.appearance, ...(patch.appearance ?? {}) },
      locale: { ...current.locale, ...(patch.locale ?? {}) },
      notifications: { ...current.notifications, ...(patch.notifications ?? {}) },
      privacy: { ...current.privacy, ...(patch.privacy ?? {}) },
      security: { ...current.security },
      advanced: { ...current.advanced, ...(patch.advanced ?? {}) }
    };

    current.set(next);
    await current.save();
    return current;
  }
}
