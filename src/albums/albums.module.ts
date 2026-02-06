import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Photo, PhotoSchema } from '../photos/schemas/photo.schema';
import { AlbumsController } from './albums.controller';
import { AlbumsService } from './albums.service';
import { Album, AlbumSchema } from './schemas/album.schema';
import { AlbumImage, AlbumImageSchema } from './schemas/album-image.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Album.name, schema: AlbumSchema },
      { name: AlbumImage.name, schema: AlbumImageSchema },
      { name: Photo.name, schema: PhotoSchema }
    ])
  ],
  controllers: [AlbumsController],
  providers: [AlbumsService],
  exports: [AlbumsService, MongooseModule]
})
export class AlbumsModule {}
