import { IsMongoId, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class UpdateFileDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== '')
  @IsMongoId()
  folderId?: string | null;
}
