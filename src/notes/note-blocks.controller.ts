import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotePagesService } from './note-pages.service';
import { CreateNoteBlockDto, ReorderBlocksDto, UpdateNoteBlockDto } from './dto/note-block.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes')
export class NoteBlocksController {
  constructor(private readonly notes: NotePagesService) {}

  @Get('pages/:id/blocks')
  list(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.notes.listBlocks(user.userId, id);
  }

  @Post('pages/:id/blocks')
  create(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Body() body: CreateNoteBlockDto) {
    return this.notes.createBlock(user.userId, id, body);
  }

  @Patch('blocks/:blockId')
  update(@CurrentUser() user: { userId: string }, @Param('blockId') blockId: string, @Body() body: UpdateNoteBlockDto) {
    return this.notes.updateBlock(user.userId, blockId, body);
  }

  @Post('blocks/reorder')
  reorder(@CurrentUser() user: { userId: string }, @Body() body: ReorderBlocksDto) {
    return this.notes.reorderBlocks(user.userId, body);
  }

  @Delete('blocks/:blockId')
  remove(@CurrentUser() user: { userId: string }, @Param('blockId') blockId: string) {
    return this.notes.deleteBlock(user.userId, blockId);
  }
}
