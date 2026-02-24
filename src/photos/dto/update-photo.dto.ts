import { IsArray, IsBoolean, IsNumber, IsOptional, IsString } from 'class-validator';
import type { UpdatePhotoRequestDto } from 'personal-cloud-shared';

export class UpdatePhotoDto implements UpdatePhotoRequestDto {
  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  locationName?: string;

  @IsOptional()
  @IsString()
  locationCity?: string;

  @IsOptional()
  @IsString()
  locationCountry?: string;

  @IsOptional()
  @IsNumber()
  locationLat?: number;

  @IsOptional()
  @IsNumber()
  locationLng?: number;

  @IsOptional()
  @IsString()
  locationPlaceId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  manualKeywords?: string[];

  @IsOptional()
  @IsBoolean()
  isFavorite?: boolean;
}
