import { IsOptional, IsString, MaxLength } from 'class-validator';
import {
  CreateVaultEntryRequestDto as SharedCreateVaultEntryRequestDto,
  UpdateVaultEntryRequestDto as SharedUpdateVaultEntryRequestDto
} from 'personal-cloud-shared';

export class CreateVaultEntryDto implements SharedCreateVaultEntryRequestDto {
  @IsString()
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  uri?: string;

  @IsString()
  @MaxLength(4096)
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  notes?: string;
}

export class UpdateVaultEntryDto implements SharedUpdateVaultEntryRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  uri?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4096)
  password?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  notes?: string;
}
