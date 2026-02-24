import { Type } from 'class-transformer';
import { IsBoolean, IsNumber, IsOptional, Max, Min, ValidateNested } from 'class-validator';
import { RawDevelopSettingsDto } from './raw-settings.dto';

export class RawExportDto {
  @ValidateNested()
  @Type(() => RawDevelopSettingsDto)
  @IsOptional()
  settings?: RawDevelopSettingsDto;

  @IsNumber()
  @Min(1)
  @Max(100)
  @IsOptional()
  quality?: number;

  @IsBoolean()
  @IsOptional()
  allowCompression?: boolean;
}
