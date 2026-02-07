import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PublicContactController } from './public-contact.controller';
import { PublicContactService } from './public-contact.service';
import { PublicContactMessage, PublicContactMessageSchema } from './schemas/public-contact-message.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: PublicContactMessage.name, schema: PublicContactMessageSchema }])],
  controllers: [PublicContactController],
  providers: [PublicContactService]
})
export class PublicContactModule {}
