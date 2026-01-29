import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DriveModule } from '../drive/drive.module';
import { Photo, PhotoSchema } from '../photos/schemas/photo.schema';
import { PublicSharesController } from './public-shares.controller';
import { Share, ShareSchema } from './schemas/share.schema';
import { SharesController } from './shares.controller';
import { SharesService } from './shares.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Share.name, schema: ShareSchema },
      { name: Photo.name, schema: PhotoSchema }
    ]),
    DriveModule
  ],
  controllers: [SharesController, PublicSharesController],
  providers: [SharesService],
  exports: [SharesService]
})
export class SharesModule {}
