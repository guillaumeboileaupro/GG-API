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
import { CalendarService } from './calendar.service';
import {
  CalendarNotesQueryDto,
  CreateCalendarNoteDto,
  UpdateCalendarNoteDto
} from './dto/calendar-note.dto';

@ApiTags('calendar')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('calendar/notes')
export class CalendarNotesController {
  constructor(private readonly calendarService: CalendarService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }, @Query() query: CalendarNotesQueryDto) {
    return this.calendarService.listNotes(user.userId, query);
  }

  @Post()
  create(@CurrentUser() user: { userId: string }, @Body() body: CreateCalendarNoteDto) {
    return this.calendarService.createNote(user.userId, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateCalendarNoteDto
  ) {
    return this.calendarService.updateNote(user.userId, id, body);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.calendarService.deleteNote(user.userId, id);
    return { success: true };
  }
}
