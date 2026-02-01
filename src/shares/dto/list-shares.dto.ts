import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ShareTargetType } from './create-share.dto';

export enum ShareState {
  Active = 'active',
  Expired = 'expired',
  Revoked = 'revoked'
}

export class ListSharesDto {
  @IsOptional()
  @IsEnum(ShareState)
  state?: ShareState;

  @IsOptional()
  @IsEnum(ShareTargetType)
  targetType?: ShareTargetType;

  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}
