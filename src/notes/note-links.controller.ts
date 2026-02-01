import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotePagesService } from './note-pages.service';
import { CreateNoteLinkDto } from './dto/note-link.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes')
export class NoteLinksController {
  constructor(private readonly notes: NotePagesService) {}

  @Get('pages/:id/backlinks')
  list(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notes.listBacklinks(user.userId, id);
  }

  @Post('links')
  create(@CurrentUser() user: { userId: string }, @Body() body: CreateNoteLinkDto) {
    return this.notes.createLink(user.userId, body);
  }

  @Delete('links/:id')
  remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notes.deleteLink(user.userId, id);
  }
}
