import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MailController } from './mail.controller';
import { GmailService } from './gmail.service';
import { GoogleMailAuthService } from './google.service';
import { MailCsrfService } from './csrf.service';
import { MailCsrfGuard } from './csrf.guard';
import { AuthGoogleController } from './oauth.controller';
import { GoogleToken, GoogleTokenSchema } from './schemas/google-token.schema';
import { MailUpload, MailUploadSchema } from './schemas/mail-upload.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: GoogleToken.name, schema: GoogleTokenSchema },
      { name: MailUpload.name, schema: MailUploadSchema }
    ])
  ],
  controllers: [MailController, AuthGoogleController],
  providers: [GmailService, GoogleMailAuthService, MailCsrfService, MailCsrfGuard]
})
export class MailModule {}
