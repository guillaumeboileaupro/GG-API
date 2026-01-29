import { IsDateString, IsEnum, IsOptional, IsString } from 'class-validator';

export enum NoteShareVisibility {
  Private = 'private',
  Public = 'public',
  Link = 'link'
}

export class CreateNoteShareDto {
  @IsOptional()
  @IsEnum(NoteShareVisibility)
  visibility?: NoteShareVisibility;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class NoteShareParamsDto {
  @IsString()
  token!: string;
}
