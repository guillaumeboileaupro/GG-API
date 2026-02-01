import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotePagesService } from './note-pages.service';
import { CreateNotePageRevisionDto } from './dto/note-page-revision.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes/pages/:id/revisions')
export class NotePageRevisionsController {
  constructor(private readonly notes: NotePagesService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notes.listRevisions(user.userId, id);
  }

  @Post()
  create(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Body() body: CreateNotePageRevisionDto) {
    return this.notes.createRevision(user.userId, id, body);
  }

  @Post(':revId/restore')
  restore(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Param('revId') revId: string) {
    return this.notes.restoreRevision(user.userId, id, revId);
  }
}
