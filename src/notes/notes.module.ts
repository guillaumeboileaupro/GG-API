import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Note, NoteSchema } from './schemas/note.schema';
import { NoteFolder, NoteFolderSchema } from './schemas/note-folder.schema';
import { NoteShare, NoteShareSchema } from './schemas/note-share.schema';
import { NoteRevision, NoteRevisionSchema } from './schemas/note-revision.schema';
import { NotesService } from './notes.service';
import { NotesController } from './notes.controller';
import { NoteFoldersController } from './note-folders.controller';
import { NoteTagsController } from './note-tags.controller';
import { NoteRevisionsController } from './note-revisions.controller';
import { NoteShareController } from './note-share.controller';
import { PublicNotesController } from './public-notes.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Note.name, schema: NoteSchema },
      { name: NoteFolder.name, schema: NoteFolderSchema },
      { name: NoteShare.name, schema: NoteShareSchema },
      { name: NoteRevision.name, schema: NoteRevisionSchema }
    ])
  ],
  controllers: [
    NotesController,
    NoteFoldersController,
    NoteTagsController,
    NoteRevisionsController,
    NoteShareController,
    PublicNotesController
  ],
  providers: [NotesService]
})
export class NotesModule {}
