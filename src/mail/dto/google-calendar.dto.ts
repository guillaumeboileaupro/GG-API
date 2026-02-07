import { IsBoolean, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class GoogleCalendarEventsQueryDto {
  @IsOptional()
  @IsString()
  calendarId?: string;

  @IsOptional()
  @IsISO8601()
  timeMin?: string;

  @IsOptional()
  @IsISO8601()
  timeMax?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(250)
  maxResults?: number;
}

export class GoogleCalendarUpcomingQueryDto {
  @IsOptional()
  @IsString()
  calendarId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  max?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  maxResults?: number;
}

export class CreateGoogleCalendarEventDto {
  @IsOptional()
  @IsString()
  calendarId?: string;

  @IsString()
  summary!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  location?: string;

  @IsISO8601()
  start!: string;

  @IsISO8601()
  end!: string;

  @IsOptional()
  @IsString()
  timeZone?: string;

  @IsOptional()
  @IsBoolean()
  allDay?: boolean;
}
