import { IsBoolean, IsNumber, IsOptional, IsString } from 'class-validator';
import type { UpdatePhotoRequestDto } from 'personal-cloud-shared';

export class UpdatePhotoDto implements UpdatePhotoRequestDto {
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
