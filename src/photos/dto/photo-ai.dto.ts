import { Type } from 'class-transformer';
import { IsArray, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class AnalyzePhotoAiDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  keywords?: string[];
}

export class PhotoAiSearchQueryDto {
  @IsString()
  keywords!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
