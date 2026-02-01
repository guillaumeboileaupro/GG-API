import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from '../users/schemas/user.schema';
import { UserSettings, UserSettingsDocument } from './schemas/user-settings.schema';
import { UserSession, UserSessionDocument } from '../auth/schemas/user-session.schema';
import { RefreshToken, RefreshTokenDocument } from '../auth/schemas/refresh-token.schema';
import { Note, NoteDocument } from '../notes/schemas/note.schema';
import { CalendarEvent, CalendarEventDocument } from '../calendar/schemas/calendar-event.schema';
import { Share, ShareDocument } from '../shares/schemas/share.schema';

@Injectable()
export class AccountService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(UserSettings.name) private readonly settingsModel: Model<UserSettingsDocument>,
    @InjectModel(UserSession.name) private readonly sessionModel: Model<UserSessionDocument>,
    @InjectModel(RefreshToken.name) private readonly refreshModel: Model<RefreshTokenDocument>,
    @InjectModel(Note.name) private readonly noteModel: Model<NoteDocument>,
    @InjectModel(CalendarEvent.name) private readonly eventModel: Model<CalendarEventDocument>,
    @InjectModel(Share.name) private readonly shareModel: Model<ShareDocument>
  ) {}

  async hardDeleteAccount(userId: string) {
    const id = new Types.ObjectId(userId);
    await Promise.all([
      this.settingsModel.deleteOne({ userId: id }).exec(),
      this.sessionModel.updateMany({ userId: id }, { revokedAt: new Date() }).exec(),
      this.refreshModel.updateMany({ userId: id }, { revokedAt: new Date() }).exec(),
      this.noteModel.deleteMany({ userId: id }).exec(),
      this.eventModel.deleteMany({ userId: id }).exec(),
      this.shareModel.deleteMany({ ownerUserId: id }).exec()
    ]);
    await this.userModel.deleteOne({ _id: id }).exec();
    return { ok: true };
  }
}
