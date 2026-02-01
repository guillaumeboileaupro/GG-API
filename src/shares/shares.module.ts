import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DriveModule } from '../drive/drive.module';
import { FileItem, FileSchema } from '../drive/schemas/file.schema';
import { Photo, PhotoSchema } from '../photos/schemas/photo.schema';
import { Album, AlbumSchema } from '../albums/schemas/album.schema';
import { Note, NoteSchema } from '../notes/schemas/note.schema';
import { CalendarEvent, CalendarEventSchema } from '../calendar/schemas/calendar-event.schema';
import { NotePage, NotePageSchema } from '../notes/schemas/note-page.schema';
import { NoteBlock, NoteBlockSchema } from '../notes/schemas/note-block.schema';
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
      { name: Album.name, schema: AlbumSchema },
      { name: Note.name, schema: NoteSchema },
      { name: CalendarEvent.name, schema: CalendarEventSchema },
      { name: NotePage.name, schema: NotePageSchema },
      { name: NoteBlock.name, schema: NoteBlockSchema }
    ]),
    DriveModule
  ],
  controllers: [SharesController, PublicSharesController],
  providers: [SharesService],
  exports: [SharesService]
})
export class SharesModule {}
