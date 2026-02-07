import { IsOptional, IsString, Length } from 'class-validator';

export class ListFilesQueryDto {
  @IsOptional()
  @IsString()
  @Length(0, 1024)
  path?: string;
}

export class DeleteFileQueryDto {
  @IsString()
  @Length(1, 1024)
  path!: string;
}
