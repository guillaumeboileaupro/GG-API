import { IsBoolean, IsEnum, IsNumber, IsOptional, Max, Min } from 'class-validator';

export enum RawProfile {
  Standard = 'standard',
  Portrait = 'portrait',
  Landscape = 'landscape'
}

export class RawDevelopSettingsDto {
  @IsNumber()
  @Min(-5)
  @Max(5)
  @IsOptional()
  exposure?: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  @IsOptional()
  contrast?: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  @IsOptional()
  highlights?: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  @IsOptional()
  shadows?: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  @IsOptional()
  whites?: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  @IsOptional()
  blacks?: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  @IsOptional()
  temperature?: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  @IsOptional()
  tint?: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  @IsOptional()
  vibrance?: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  @IsOptional()
  saturation?: number;

  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  sharpening?: number;

  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  noiseReduction?: number;

  @IsBoolean()
  @IsOptional()
  lensCorrection?: boolean;

  @IsEnum(RawProfile)
  @IsOptional()
  profile?: RawProfile;
}
