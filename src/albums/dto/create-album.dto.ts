import { IsOptional, IsString } from 'class-validator';

export class CreateAlbumDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  title?: string;
}
