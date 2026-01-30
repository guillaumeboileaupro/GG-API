import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';
import { UserSettings, UserSettingsSchema } from './schemas/user-settings.schema';
import { SecurityController } from './security.controller';
import { SecurityService } from './security.service';
import { RefreshToken, RefreshTokenSchema } from '../auth/schemas/refresh-token.schema';
import { UserSession, UserSessionSchema } from '../auth/schemas/user-session.schema';
import { UsersModule } from '../users/users.module';
import { AccountController } from './account.controller';
import { ExportService } from './export.service';
import { AccountService } from './account.service';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Note, NoteSchema } from '../notes/schemas/note.schema';
import { CalendarEvent, CalendarEventSchema } from '../calendar/schemas/calendar-event.schema';
import { Share, ShareSchema } from '../shares/schemas/share.schema';
import { FileItem, FileSchema } from '../drive/schemas/file.schema';

@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([
      { name: UserSettings.name, schema: UserSettingsSchema },
      { name: RefreshToken.name, schema: RefreshTokenSchema },
      { name: UserSession.name, schema: UserSessionSchema },
      { name: User.name, schema: UserSchema },
      { name: Note.name, schema: NoteSchema },
      { name: CalendarEvent.name, schema: CalendarEventSchema },
      { name: Share.name, schema: ShareSchema },
      { name: FileItem.name, schema: FileSchema }
    ])
  ],
  controllers: [SettingsController, SecurityController, AccountController],
  providers: [SettingsService, SecurityService, ExportService, AccountService]
})
export class SettingsModule {}
