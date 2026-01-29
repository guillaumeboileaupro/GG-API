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
  CalendarEventsQueryDto,
  CreateCalendarEventDto,
  UpdateCalendarEventDto
} from './dto/calendar-event.dto';

@ApiTags('calendar')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('calendar/events')
export class CalendarEventsController {
  constructor(private readonly calendarService: CalendarService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }, @Query() query: CalendarEventsQueryDto) {
    return this.calendarService.listEvents(user.userId, query);
  }

  @Post()
  create(@CurrentUser() user: { userId: string }, @Body() body: CreateCalendarEventDto) {
    return this.calendarService.createEvent(user.userId, body);
  }

  @Get(':id')
  get(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.calendarService.getEvent(user.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateCalendarEventDto
  ) {
    return this.calendarService.updateEvent(user.userId, id, body);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.calendarService.deleteEvent(user.userId, id);
    return { success: true };
  }
}
