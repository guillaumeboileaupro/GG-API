import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotesService } from './notes.service';
import { NoteTagsQueryDto } from './dto/note.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes/tags')
export class NoteTagsController {
  constructor(private readonly notesService: NotesService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }, @Query() query: NoteTagsQueryDto) {
    return this.notesService.listTags(user.userId, query);
  }
}
