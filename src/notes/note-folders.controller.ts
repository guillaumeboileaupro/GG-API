import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotesService } from './notes.service';
import { CreateNoteFolderDto, UpdateNoteFolderDto } from './dto/note-folder.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes/folders')
export class NoteFoldersController {
  constructor(private readonly notesService: NotesService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }) {
    return this.notesService.listFolders(user.userId);
  }

  @Post()
  create(@CurrentUser() user: { userId: string }, @Body() body: CreateNoteFolderDto) {
    return this.notesService.createFolder(user.userId, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateNoteFolderDto
  ) {
    return this.notesService.updateFolder(user.userId, id, body);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.notesService.deleteFolder(user.userId, id);
    return { success: true };
  }
}
