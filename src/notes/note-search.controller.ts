import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotePagesService } from './note-pages.service';
import { NoteSearchDto } from './dto/note-search.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes/search')
export class NoteSearchController {
  constructor(private readonly notes: NotePagesService) {}

  @Get()
  search(@CurrentUser() user: { userId: string }, @Query() query: NoteSearchDto) {
    return this.notes.search(user.userId, query.q);
  }
}
