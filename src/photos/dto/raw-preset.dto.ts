import { Type } from 'class-transformer';
import { IsNotEmpty, IsString, ValidateNested } from 'class-validator';
import { RawDevelopSettingsDto } from './raw-settings.dto';

export class CreateRawPresetDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ValidateNested()
  @Type(() => RawDevelopSettingsDto)
  settings!: RawDevelopSettingsDto;
}
