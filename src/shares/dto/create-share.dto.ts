import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';

export enum ShareTargetType {
  Asset = 'asset',
  Album = 'album',
  Note = 'note',
  NotePage = 'note_page',
  Cv = 'cv',
  CalendarEvent = 'calendar_event'
}

export enum ShareVisibility {
  Link = 'link',
  Private = 'private'
}

export class CreateShareDto {
  @IsEnum(ShareTargetType)
  targetType!: ShareTargetType;

  @IsString()
  targetId!: string;

  @IsOptional()
  @IsEnum(ShareVisibility)
  visibility?: ShareVisibility;

  @IsOptional()
  @IsBoolean()
  allowDownload?: boolean;

  @IsOptional()
  @IsBoolean()
  allowPreview?: boolean;

  @IsOptional()
  @IsString()
  expiresAt?: string;
}
