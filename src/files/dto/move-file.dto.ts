import { IsOptional, IsString, Length } from 'class-validator';

export class MoveFileDto {
  @IsOptional()
  @IsString()
  @Length(1, 1024)
  from?: string;

  @IsOptional()
  @IsString()
  @Length(1, 1024)
  to?: string;

  @IsOptional()
  @IsString()
  @Length(1, 1024)
  fromPath?: string;

  @IsOptional()
  @IsString()
  @Length(1, 1024)
  toPath?: string;
}
