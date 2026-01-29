import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Album, AlbumSchema } from '../albums/schemas/album.schema';
import { FileItem, FileSchema } from '../drive/schemas/file.schema';
import { Photo, PhotoSchema } from '../photos/schemas/photo.schema';
import { WelcomeController } from './welcome.controller';
import { WelcomeService } from './welcome.service';
import { WelcomeLocation, WelcomeLocationSchema } from './schemas/welcome-location.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FileItem.name, schema: FileSchema },
      { name: Photo.name, schema: PhotoSchema },
      { name: Album.name, schema: AlbumSchema },
      { name: WelcomeLocation.name, schema: WelcomeLocationSchema }
    ])
  ],
  controllers: [WelcomeController],
  providers: [WelcomeService]
})
export class WelcomeModule {}
