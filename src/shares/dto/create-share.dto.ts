import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';

export class CreateShareDto {
  @IsOptional()
  @IsString()
  resourceId?: string;

  @IsOptional()
  @IsIn(['file', 'photo'])
  resourceType?: 'file' | 'photo';

  @IsOptional()
  @IsString()
  targetId?: string;

  @IsOptional()
  @IsIn(['file', 'photo'])
  targetType?: 'file' | 'photo';

  @Type(() => Boolean)
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @IsString()
  expiresAt?: string;
}
