import { ArrayMaxSize, IsArray, IsOptional, IsString, Length } from 'class-validator';

export class InspectZipQueryDto {
  @IsString()
  @Length(1, 1024)
  path!: string;
}

export class ExtractZipDto {
  @IsString()
  @Length(1, 1024)
  zipPath!: string;

  @IsOptional()
  @IsString()
  @Length(0, 1024)
  destinationPath?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10000)
  @IsString({ each: true })
  @Length(1, 2048, { each: true })
  entries?: string[];
}

