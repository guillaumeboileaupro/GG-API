import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { UsersService } from '../users/users.service';
import { UserSettings, UserSettingsDocument } from './schemas/user-settings.schema';
import { Note, NoteDocument } from '../notes/schemas/note.schema';
import { CalendarEvent, CalendarEventDocument } from '../calendar/schemas/calendar-event.schema';
import { Share, ShareDocument } from '../shares/schemas/share.schema';
import { FileItem, FileDocument } from '../drive/schemas/file.schema';

@Injectable()
export class ExportService {
  constructor(
    private readonly usersService: UsersService,
    @InjectModel(UserSettings.name) private readonly settingsModel: Model<UserSettingsDocument>,
    @InjectModel(Note.name) private readonly noteModel: Model<NoteDocument>,
    @InjectModel(CalendarEvent.name) private readonly eventModel: Model<CalendarEventDocument>,
    @InjectModel(Share.name) private readonly shareModel: Model<ShareDocument>,
    @InjectModel(FileItem.name) private readonly fileModel: Model<FileDocument>
  ) {}

  async buildExportBundle(userId: string) {
    const user = await this.usersService.findById(userId);
    const settings = await this.settingsModel.findOne({ userId: new Types.ObjectId(userId) }).exec();
    const notes = await this.noteModel.find({ userId: new Types.ObjectId(userId) }).exec();
    const calendarEvents = await this.eventModel.find({ userId: new Types.ObjectId(userId) }).exec();
    const shares = await this.shareModel.find({ ownerUserId: new Types.ObjectId(userId) }).exec();
    const assetsMeta = await this.fileModel
      .find({ ownerId: new Types.ObjectId(userId) })
      .select('_id name mimeType size isFolder folderId createdAt updatedAt deletedAt')
      .exec();

    return {
      user: {
        id: user._id.toString(),
        email: user.email,
        displayName: user.displayName,
        firstName: user.firstName,
        username: user.username,
        bio: user.bio,
        avatarAssetId: user.avatarAssetId,
        createdAt: user.createdAt,
        lastLoginAt: user.lastLoginAt
      },
      settings,
      notes,
      calendarEvents,
      shares,
      assetsMeta
    };
  }
}
