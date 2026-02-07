import { IsOptional, IsString, Length } from 'class-validator';

export class UploadFileDto {
  @IsOptional()
  @IsString()
  @Length(0, 1024)
  path?: string;
}
