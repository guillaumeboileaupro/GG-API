import { Body, Controller, Delete, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotesService } from './notes.service';
import { CreateNoteShareDto } from './dto/note-share.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes')
export class NoteShareController {
  constructor(private readonly notesService: NotesService) {}

  @Post(':id/share')
  createShare(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: CreateNoteShareDto
  ) {
    return this.notesService.createShare(user.userId, id, body);
  }

  @Delete('share/:id')
  async deleteShare(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.notesService.deleteShare(user.userId, id);
    return { success: true };
  }
}
