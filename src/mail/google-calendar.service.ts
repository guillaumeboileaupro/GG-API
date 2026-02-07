import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { calendar_v3, google } from 'googleapis';
import { CreateGoogleCalendarEventDto } from './dto/google-calendar.dto';
import { GoogleMailAuthService } from './google.service';

type GoogleCalendarItemDto = {
  id: string;
  summary: string;
  description?: string;
  primary: boolean;
  timeZone?: string;
  accessRole?: string;
  backgroundColor?: string;
  foregroundColor?: string;
};

type GoogleCalendarEventDto = {
  id: string;
  calendarId: string;
  summary: string;
  description?: string;
  location?: string;
  status?: string;
  htmlLink?: string;
  start?: string;
  end?: string;
  allDay: boolean;
};

@Injectable()
export class GoogleCalendarService {
  constructor(private readonly googleAuth: GoogleMailAuthService) {}

  async listCalendars(ownerId: string): Promise<{ connected: true; items: GoogleCalendarItemDto[] }> {
    const { client, scopes } = await this.googleAuth.getAuthorizedClient(ownerId);
    this.assertCalendarScopes(scopes);
    const calendar = google.calendar({ version: 'v3', auth: client });
    const response = await calendar.calendarList.list({
      maxResults: 100,
      showDeleted: false,
      showHidden: false
    });

    const items = (response.data.items ?? []).map((item) => ({
      id: item.id || '',
      summary: item.summary || item.id || '',
      description: item.description ?? undefined,
      primary: item.primary === true,
      timeZone: item.timeZone ?? undefined,
      accessRole: item.accessRole ?? undefined,
      backgroundColor: item.backgroundColor ?? undefined,
      foregroundColor: item.foregroundColor ?? undefined
    })).filter((item) => item.id);

    return { connected: true, items };
  }

  async listEvents(
    ownerId: string,
    params: { calendarId?: string; timeMin?: string; timeMax?: string; maxResults?: number }
  ): Promise<{ connected: true; items: GoogleCalendarEventDto[] }> {
    const { client, scopes } = await this.googleAuth.getAuthorizedClient(ownerId);
    this.assertCalendarScopes(scopes);
    const calendar = google.calendar({ version: 'v3', auth: client });

    const calendarId = params.calendarId?.trim() || 'primary';
    const now = new Date();
    const defaultTimeMax = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const timeMin = params.timeMin ? new Date(params.timeMin).toISOString() : now.toISOString();
    const timeMax = params.timeMax ? new Date(params.timeMax).toISOString() : defaultTimeMax.toISOString();
    const maxResults = Math.max(1, Math.min(250, params.maxResults ?? 50));

    const response = await calendar.events.list({
      calendarId,
      timeMin,
      timeMax,
      maxResults,
      singleEvents: true,
      orderBy: 'startTime'
    });

    const items = (response.data.items ?? [])
      .filter((event) => Boolean(event.id))
      .map((event) => this.toEventDto(event, calendarId));

    return { connected: true, items };
  }

  async listUpcoming(
    ownerId: string,
    params: { calendarId?: string; maxResults?: number; max?: number }
  ): Promise<{ connected: true; items: GoogleCalendarEventDto[] }> {
    const calendarId = params.calendarId?.trim() || 'primary';
    const limit = params.max ?? params.maxResults;
    const maxResults = Math.max(1, Math.min(50, limit ?? 10));
    return this.listEvents(ownerId, {
      calendarId,
      maxResults
    });
  }

  async createEvent(ownerId: string, payload: CreateGoogleCalendarEventDto): Promise<GoogleCalendarEventDto> {
    const { client, scopes } = await this.googleAuth.getAuthorizedClient(ownerId);
    this.assertCalendarScopes(scopes);
    const calendar = google.calendar({ version: 'v3', auth: client });

    const summary = payload.summary?.trim();
    if (!summary) {
      throw new BadRequestException('summary is required');
    }

    const startDate = new Date(payload.start);
    const endDate = new Date(payload.end);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      throw new BadRequestException('Invalid start/end date');
    }
    if (endDate.getTime() <= startDate.getTime()) {
      throw new BadRequestException('end must be greater than start');
    }

    const calendarId = payload.calendarId?.trim() || 'primary';
    const eventPayload: calendar_v3.Schema$Event = {
      summary,
      description: payload.description?.trim() || undefined,
      location: payload.location?.trim() || undefined
    };

    if (payload.allDay) {
      eventPayload.start = { date: startDate.toISOString().slice(0, 10) };
      eventPayload.end = { date: endDate.toISOString().slice(0, 10) };
    } else {
      eventPayload.start = {
        dateTime: startDate.toISOString(),
        timeZone: payload.timeZone || undefined
      };
      eventPayload.end = {
        dateTime: endDate.toISOString(),
        timeZone: payload.timeZone || undefined
      };
    }

    const response = await calendar.events.insert({
      calendarId,
      requestBody: eventPayload
    });

    if (!response.data.id) {
      throw new BadRequestException('Google Calendar did not return an event id');
    }

    return this.toEventDto(response.data, calendarId);
  }

  private assertCalendarScopes(scopes: string[] | undefined) {
    const source = scopes ?? [];
    const hasCalendarScope = source.some((scope) => scope.includes('/auth/calendar'));
    if (!hasCalendarScope) {
      throw new UnauthorizedException('Google Calendar scope missing. Reconnect Google.');
    }
  }

  private toEventDto(event: calendar_v3.Schema$Event, calendarId: string): GoogleCalendarEventDto {
    const start = event.start?.dateTime || event.start?.date || undefined;
    const end = event.end?.dateTime || event.end?.date || undefined;
    return {
      id: event.id || '',
      calendarId,
      summary: event.summary || '(untitled)',
      description: event.description ?? undefined,
      location: event.location ?? undefined,
      status: event.status ?? undefined,
      htmlLink: event.htmlLink ?? undefined,
      start,
      end,
      allDay: Boolean(event.start?.date && !event.start?.dateTime)
    };
  }
}
