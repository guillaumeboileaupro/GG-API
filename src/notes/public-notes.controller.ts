import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { NotesService } from './notes.service';

@ApiTags('public')
@Controller('public/notes')
export class PublicNotesController {
  constructor(private readonly notesService: NotesService) {}

  @Get(':token')
  get(@Param('token') token: string) {
    return this.notesService.getPublicNoteByToken(token);
  }
}
