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
import { MailAccount, MailAccountSchema } from './schemas/mail-account.schema';
import { MailAccountsService } from './mail-accounts.service';
import { ImapService } from './imap.service';
import { MailUnifiedService } from './mail-unified.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: GoogleToken.name, schema: GoogleTokenSchema },
      { name: MailUpload.name, schema: MailUploadSchema },
      { name: MailAccount.name, schema: MailAccountSchema }
    ])
  ],
  controllers: [MailController, AuthGoogleController],
  providers: [
    GmailService,
    GoogleMailAuthService,
    MailCsrfService,
    MailCsrfGuard,
    MailAccountsService,
    ImapService,
    MailUnifiedService
  ]
})
export class MailModule {}
