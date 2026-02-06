import { ArrayNotEmpty, IsArray, IsString } from 'class-validator';

export class AddAlbumImagesDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  imageIds!: string[];
}
