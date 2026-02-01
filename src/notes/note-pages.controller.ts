import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotePagesService } from './note-pages.service';
import { CreateNotePageDto, ListNotePagesDto, UpdateNotePageDto } from './dto/note-page.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes/pages')
export class NotePagesController {
  constructor(private readonly notes: NotePagesService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }, @Query() query: ListNotePagesDto) {
    return this.notes.listPages(user.userId, query);
  }

  @Post()
  create(@CurrentUser() user: { userId: string }, @Body() body: CreateNotePageDto) {
    return this.notes.createPage(user.userId, body);
  }

  @Get(':id')
  get(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notes.getPage(user.userId, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Body() body: UpdateNotePageDto) {
    return this.notes.updatePage(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notes.softDeletePage(user.userId, id);
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notes.restorePage(user.userId, id);
  }

  @Delete(':id/hard')
  hardDelete(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notes.hardDeletePage(user.userId, id);
  }

  @Post(':id/share')
  createShare(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Body() body: { expiresAt?: string; allowDownload?: boolean }) {
    return this.notes.createShare(user.userId, id, body);
  }

  @Get(':id/shares')
  listShares(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notes.listSharesForPage(user.userId, id);
  }
}
