import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ContactsGoogleController } from './contacts-google.controller';
import { ContactsController } from './contacts.controller';
import { ContactsService } from './contacts.service';
import { GoogleContactsService } from './google-contacts.service';
import { Contact, ContactSchema } from './schemas/contact.schema';
import {
  GoogleContactsIntegration,
  GoogleContactsIntegrationSchema
} from './schemas/google-contacts.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Contact.name, schema: ContactSchema },
      { name: GoogleContactsIntegration.name, schema: GoogleContactsIntegrationSchema }
    ])
  ],
  controllers: [ContactsController, ContactsGoogleController],
  providers: [ContactsService, GoogleContactsService]
})
export class ContactsModule {}
