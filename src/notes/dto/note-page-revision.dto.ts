import { IsOptional, IsString } from 'class-validator';

export class CreateNotePageRevisionDto {
  @IsOptional()
  @IsString()
  reason?: string;
}
