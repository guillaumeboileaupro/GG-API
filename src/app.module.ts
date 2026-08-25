import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { appConfig } from './common/config';
import { CommonModule } from './common/common.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { UsersModule } from './users/users.module';
import { GroupsModule } from './groups/groups.module';
import { MembershipsModule } from './memberships/memberships.module';
import { AclModule } from './acl/acl.module';
import { AuthorizationService } from './common/authz.service';
import { PhotosModule } from './photos/photos.module';
import { DriveModule } from './drive/drive.module';
import { MailModule } from './mail/mail.module';
import { AlbumsModule } from './albums/albums.module';
import { SharesModule } from './shares/shares.module';
import { WelcomeModule } from './welcome/welcome.module';
import { CalendarModule } from './calendar/calendar.module';
import { NotesModule } from './notes/notes.module';
import { SettingsModule } from './settings/settings.module';
import { HealthModule } from './health/health.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { StorageModule } from './storage/storage.module';
import { AdminModule } from './admin/admin.module';
import { CvModule } from './cv/cv.module';
import { CvAgentModule } from './cv-agent/cv-agent.module';
import { FilesModule } from './files/files.module';
import { ContactsModule } from './contacts/contacts.module';
import { PublicContactModule } from './public-contact/public-contact.module';
import { WeatherModule } from './weather/weather.module';
import { VaultModule } from './vault/vault.module';

@Module({
  imports: [
    CommonModule,
    MongooseModule.forRoot(appConfig.mongoUri),
    AuthModule,
    UsersModule,
    GroupsModule,
    MembershipsModule,
    AclModule,
    DriveModule,
    PhotosModule,
    MailModule,
    AlbumsModule,
    SharesModule,
    WelcomeModule,
    HealthModule,
    CalendarModule,
    NotesModule,
    SettingsModule,
    MonitoringModule,
    StorageModule,
    AdminModule,
    CvModule,
    CvAgentModule,
    FilesModule,
    ContactsModule,
    PublicContactModule,
    WeatherModule,
    VaultModule
  ],
  providers: [
    AuthorizationService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard
    }
  ]
})
export class AppModule {}
