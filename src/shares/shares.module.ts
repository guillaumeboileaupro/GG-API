import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { FileItem, FileSchema } from '../drive/schemas/file.schema';
import { Photo, PhotoSchema } from '../photos/schemas/photo.schema';
import { Note, NoteSchema } from '../notes/schemas/note.schema';
import { CalendarEvent, CalendarEventSchema } from '../calendar/schemas/calendar-event.schema';
import { Album, AlbumSchema } from '../albums/schemas/album.schema';
import { AlbumImage, AlbumImageSchema } from '../albums/schemas/album-image.schema';
import { PublicSharesController } from './public-shares.controller';
import { Share, ShareSchema } from './schemas/share.schema';
import { SharesController } from './shares.controller';
import { SharesService } from './shares.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Share.name, schema: ShareSchema },
      { name: Photo.name, schema: PhotoSchema },
      { name: FileItem.name, schema: FileSchema },
      { name: Note.name, schema: NoteSchema },
      { name: CalendarEvent.name, schema: CalendarEventSchema },
      { name: Album.name, schema: AlbumSchema },
      { name: AlbumImage.name, schema: AlbumImageSchema }
    ])
  ],
  controllers: [SharesController, PublicSharesController],
  providers: [SharesService],
  exports: [SharesService]
})
export class SharesModule {}
