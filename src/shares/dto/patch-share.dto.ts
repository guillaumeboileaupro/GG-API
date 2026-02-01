import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';
import { ShareVisibility } from './create-share.dto';

export class PatchShareDto {
  @IsOptional()
  @IsEnum(ShareVisibility)
  visibility?: ShareVisibility;

  @IsOptional()
  @IsBoolean()
  allowDownload?: boolean;

  @IsOptional()
  @IsBoolean()
  allowPreview?: boolean;

  @IsOptional()
  @IsString()
  expiresAt?: string | null;
}
