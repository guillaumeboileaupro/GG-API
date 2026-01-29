import { ArrayNotEmpty, IsArray, IsString } from 'class-validator';

export class AddPhotosDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  photoIds!: string[];
}
