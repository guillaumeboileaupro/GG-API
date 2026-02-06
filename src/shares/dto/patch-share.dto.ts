import { IsOptional, IsString } from 'class-validator';

export class PatchShareDto {
  @IsOptional()
  @IsString()
  expiresAt?: string | null;
}
