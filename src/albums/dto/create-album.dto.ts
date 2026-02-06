import { IsOptional, IsString } from 'class-validator';

export class CreateAlbumDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;
}
