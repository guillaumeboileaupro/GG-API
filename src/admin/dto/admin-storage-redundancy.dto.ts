import { IsOptional, IsString, Matches } from 'class-validator';

const VOLUME_TOKEN_PATTERN = /^[A-Za-z0-9._-]+$/;

export class AdminStorageRedundancyRepairDto {
  @IsString()
  @Matches(VOLUME_TOKEN_PATTERN)
  target!: string;

  @IsOptional()
  @IsString()
  @Matches(VOLUME_TOKEN_PATTERN)
  source?: string;
}
