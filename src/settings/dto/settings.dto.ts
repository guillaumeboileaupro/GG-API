import {
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested
} from 'class-validator';
import { Type } from 'class-transformer';

export class AppearanceDto {
  @IsOptional()
  @IsEnum(['light', 'dark', 'system'])
  theme?: 'light' | 'dark' | 'system';

  @IsOptional()
  @IsBoolean()
  denseMode?: boolean;

  @IsOptional()
  @IsBoolean()
  reduceMotion?: boolean;
}

export class LocaleDto {
  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsEnum(['auto', 'DMY', 'MDY'])
  dateFormat?: 'auto' | 'DMY' | 'MDY';

  @IsOptional()
  @IsEnum(['24h', '12h'])
  timeFormat?: '24h' | '12h';
}

export class NotificationsDto {
  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  systemEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  calendarReminders?: boolean;

  @IsOptional()
  @IsBoolean()
  shareAlerts?: boolean;
}

export class PrivacyDto {
  @IsOptional()
  @IsEnum(['private', 'public'])
  accountVisibility?: 'private' | 'public';

  @IsOptional()
  @IsBoolean()
  allowLinkSharing?: boolean;

  @IsOptional()
  @IsBoolean()
  allowPublicIndexing?: boolean;
}

export class AdvancedDto {
  @IsOptional()
  @IsBoolean()
  telemetryEnabled?: boolean;
}

export class PatchSettingsDto {
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AppearanceDto)
  appearance?: AppearanceDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => LocaleDto)
  locale?: LocaleDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => NotificationsDto)
  notifications?: NotificationsDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PrivacyDto)
  privacy?: PrivacyDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AdvancedDto)
  advanced?: AdvancedDto;
}
