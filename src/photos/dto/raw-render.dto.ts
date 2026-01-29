import { Type } from 'class-transformer';
import { IsOptional, ValidateNested } from 'class-validator';
import { RawDevelopSettingsDto } from './raw-settings.dto';

export class RawRenderDto {
  @ValidateNested()
  @Type(() => RawDevelopSettingsDto)
  @IsOptional()
  settings?: RawDevelopSettingsDto;
}
