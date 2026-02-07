import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import {
  CreateGoogleCalendarEventDto,
  GoogleCalendarEventsQueryDto,
  GoogleCalendarUpcomingQueryDto
} from './dto/google-calendar.dto';
import { rethrowGoogleAuthError } from './google-api-error.util';
import { GoogleCalendarService } from './google-calendar.service';

@ApiTags('google-calendar')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('google/calendar')
export class GoogleCalendarController {
  constructor(private readonly googleCalendar: GoogleCalendarService) {}

  @Get('list')
  async listCalendars(@CurrentUser() user: { userId: string }) {
    try {
      return await this.googleCalendar.listCalendars(user.userId);
    } catch (error) {
      rethrowGoogleAuthError(error);
    }
  }

  @Get('events')
  async listEvents(
    @CurrentUser() user: { userId: string },
    @Query() query: GoogleCalendarEventsQueryDto
  ) {
    try {
      return await this.googleCalendar.listEvents(user.userId, query);
    } catch (error) {
      rethrowGoogleAuthError(error);
    }
  }

  @Get('upcoming')
  async listUpcoming(
    @CurrentUser() user: { userId: string },
    @Query() query: GoogleCalendarUpcomingQueryDto
  ) {
    try {
      return await this.googleCalendar.listUpcoming(user.userId, query);
    } catch (error) {
      rethrowGoogleAuthError(error);
    }
  }

  @Post('events')
  async createEvent(
    @CurrentUser() user: { userId: string },
    @Body() body: CreateGoogleCalendarEventDto
  ) {
    try {
      return await this.googleCalendar.createEvent(user.userId, body);
    } catch (error) {
      rethrowGoogleAuthError(error);
    }
  }
}
