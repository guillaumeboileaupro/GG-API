import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotesService } from './notes.service';
import { CreateNoteDto, NotesQueryDto, UpdateNoteDto } from './dto/note.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes')
export class NotesController {
  constructor(private readonly notesService: NotesService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }, @Query() query: NotesQueryDto) {
    return this.notesService.listNotes(user.userId, query);
  }

  @Post()
  create(@CurrentUser() user: { userId: string }, @Body() body: CreateNoteDto) {
    return this.notesService.createNote(user.userId, body);
  }

  @Get(':id([0-9a-fA-F]{24})')
  get(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notesService.getNote(user.userId, id);
  }

  @Patch(':id([0-9a-fA-F]{24})')
  update(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateNoteDto
  ) {
    return this.notesService.updateNote(user.userId, id, body);
  }

  @Delete(':id([0-9a-fA-F]{24})')
  async softDelete(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.notesService.softDelete(user.userId, id);
    return { success: true };
  }

  @Post(':id([0-9a-fA-F]{24})/restore')
  restore(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notesService.restore(user.userId, id);
  }

  @Delete(':id([0-9a-fA-F]{24})/hard')
  async hardDelete(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.notesService.hardDelete(user.userId, id);
    return { success: true };
  }
}
