import { IsOptional, IsString } from 'class-validator';
import type { CreateGroupRequestDto } from 'personal-cloud-shared';

export class CreateGroupDto implements CreateGroupRequestDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;
}
