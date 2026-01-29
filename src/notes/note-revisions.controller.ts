import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotesService } from './notes.service';
import { CreateNoteRevisionDto } from './dto/note-revision.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes/:id/revisions')
export class NoteRevisionsController {
  constructor(private readonly notesService: NotesService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notesService.listRevisions(user.userId, id);
  }

  @Post()
  create(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: CreateNoteRevisionDto
  ) {
    return this.notesService.createRevision(user.userId, id, body);
  }

  @Post(':revId/restore')
  restore(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Param('revId') revId: string
  ) {
    return this.notesService.restoreRevision(user.userId, id, revId);
  }
}
