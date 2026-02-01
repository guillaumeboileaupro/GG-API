import { IsNotEmpty, IsString } from 'class-validator';

export class CreateNoteLinkDto {
  @IsString()
  @IsNotEmpty()
  fromPageId!: string;

  @IsString()
  @IsNotEmpty()
  toPageId!: string;
}
