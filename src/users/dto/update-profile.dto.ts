import { IsOptional, IsString } from 'class-validator';
import type { UpdateProfileRequestDto } from 'personal-cloud-shared';

export class UpdateProfileDto implements UpdateProfileRequestDto {
  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  avatarUrl?: string;
}
