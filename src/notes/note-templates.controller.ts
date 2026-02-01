import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { NotePagesService } from './note-pages.service';
import { CreateNoteTemplateDto, CreatePageFromTemplateDto } from './dto/note-template.dto';

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes/templates')
export class NoteTemplatesController {
  constructor(private readonly notes: NotePagesService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }) {
    return this.notes.listTemplates(user.userId);
  }

  @Post()
  create(@CurrentUser() user: { userId: string }, @Body() body: CreateNoteTemplateDto) {
    return this.notes.createTemplate(user.userId, body);
  }
}

@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notes/pages/from-template')
export class NoteTemplatePagesController {
  constructor(private readonly notes: NotePagesService) {}

  @Post(':templateId')
  createPage(
    @CurrentUser() user: { userId: string },
    @Param('templateId') templateId: string,
    @Body() body: CreatePageFromTemplateDto
  ) {
    return this.notes.createFromTemplate(user.userId, templateId, body);
  }
}
