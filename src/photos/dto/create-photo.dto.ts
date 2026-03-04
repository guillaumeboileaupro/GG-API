import { IsArray, IsBoolean, IsDateString, IsNumber, IsObject, IsOptional, IsString } from 'class-validator';
import type { CreatePhotoRequestDto } from 'personal-cloud-shared';

export class CreatePhotoDto implements CreatePhotoRequestDto {
  @IsString()
  fileId!: string;

  @IsOptional()
  @IsDateString()
  takenAt?: string;

  @IsOptional()
  @IsObject()
  exif?: Record<string, JsonValue>;

  @IsOptional()
  @IsNumber()
  width?: number;

  @IsOptional()
  @IsNumber()
  height?: number;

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
