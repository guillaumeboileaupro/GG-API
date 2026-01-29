import { IsBoolean, IsDateString, IsNumber, IsObject, IsOptional, IsString } from 'class-validator';
import type { CreatePhotoRequestDto } from 'personal-cloud-shared';

export class CreatePhotoDto implements CreatePhotoRequestDto {
  @IsString()
  fileId!: string;

  @IsOptional()
  @IsDateString()
  takenAt?: string;

  @IsOptional()
  @IsObject()
  exif?: Record<string, unknown>;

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
  @IsNumber()
  locationLat?: number;

  @IsOptional()
  @IsNumber()
  locationLng?: number;

  @IsOptional()
  @IsString()
  locationPlaceId?: string;

  @IsOptional()
  @IsBoolean()
  isFavorite?: boolean;
}
