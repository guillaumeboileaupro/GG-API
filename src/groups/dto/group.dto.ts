import { IsOptional, IsString } from 'class-validator';
import type { CreateGroupRequestDto } from 'gg-shared';

export class CreateGroupDto implements CreateGroupRequestDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;
}
