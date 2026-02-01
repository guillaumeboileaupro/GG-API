import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Note, NoteSchema } from './schemas/note.schema';
import { NoteFolder, NoteFolderSchema } from './schemas/note-folder.schema';
import { NoteShare, NoteShareSchema } from './schemas/note-share.schema';
import { NoteRevision, NoteRevisionSchema } from './schemas/note-revision.schema';
import { NotePage, NotePageSchema } from './schemas/note-page.schema';
import { NoteBlock, NoteBlockSchema } from './schemas/note-block.schema';
import { NoteLink, NoteLinkSchema } from './schemas/note-link.schema';
import { NoteTemplate, NoteTemplateSchema } from './schemas/note-template.schema';
import { NotePageRevision, NotePageRevisionSchema } from './schemas/note-page-revision.schema';
import { NotesService } from './notes.service';
import { NotesController } from './notes.controller';
import { NoteFoldersController } from './note-folders.controller';
import { NoteTagsController } from './note-tags.controller';
import { NoteRevisionsController } from './note-revisions.controller';
import { NoteShareController } from './note-share.controller';
import { PublicNotesController } from './public-notes.controller';
import { NotePagesController } from './note-pages.controller';
import { NoteBlocksController } from './note-blocks.controller';
import { NoteLinksController } from './note-links.controller';
import { NoteSearchController } from './note-search.controller';
import { NoteTemplatesController, NoteTemplatePagesController } from './note-templates.controller';
import { NotePageRevisionsController } from './note-page-revisions.controller';
import { NotePagesService } from './note-pages.service';
import { SharesModule } from '../shares/shares.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Note.name, schema: NoteSchema },
      { name: NoteFolder.name, schema: NoteFolderSchema },
      { name: NoteShare.name, schema: NoteShareSchema },
      { name: NoteRevision.name, schema: NoteRevisionSchema },
      { name: NotePage.name, schema: NotePageSchema },
      { name: NoteBlock.name, schema: NoteBlockSchema },
      { name: NoteLink.name, schema: NoteLinkSchema },
      { name: NoteTemplate.name, schema: NoteTemplateSchema },
      { name: NotePageRevision.name, schema: NotePageRevisionSchema }
    ]),
    SharesModule
  ],
  controllers: [
    NotesController,
    NoteFoldersController,
    NoteTagsController,
    NoteRevisionsController,
    NoteShareController,
    PublicNotesController,
    NotePagesController,
    NoteBlocksController,
    NoteLinksController,
    NoteSearchController,
    NoteTemplatesController,
    NoteTemplatePagesController,
    NotePageRevisionsController
  ],
  providers: [NotesService, NotePagesService]
})
export class NotesModule {}
