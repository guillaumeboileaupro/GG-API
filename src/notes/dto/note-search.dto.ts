import { IsNotEmpty, IsString } from 'class-validator';

export class NoteSearchDto {
  @IsString()
  @IsNotEmpty()
  q!: string;
}
