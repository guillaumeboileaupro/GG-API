import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CalendarService } from './calendar.service';
import { CalendarSearchQueryDto } from './dto/calendar-search.dto';

@ApiTags('calendar')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('calendar/search')
export class CalendarSearchController {
  constructor(private readonly calendarService: CalendarService) {}

  @Get()
  search(@CurrentUser() user: { userId: string }, @Query() query: CalendarSearchQueryDto) {
    return this.calendarService.search(user.userId, query.q, query.from, query.to);
  }
}
