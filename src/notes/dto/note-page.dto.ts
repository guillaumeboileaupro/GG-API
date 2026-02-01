import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, IsInt, Min, Max } from 'class-validator';

export enum NotePageState {
  Active = 'active',
  Archived = 'archived',
  Trash = 'trash'
}

export enum NotePageSort {
  UpdatedAt = 'updatedAt',
  Title = 'title'
}

export class ListNotePagesDto {
  @IsOptional()
  @IsEnum(NotePageState)
  state?: NotePageState;

  @IsOptional()
  @IsString()
  parentId?: string;

  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsEnum(NotePageSort)
  sort?: NotePageSort;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class CreateNotePageDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  parentId?: string;

  @IsOptional()
  @IsString()
  icon?: string;

  @IsOptional()
  @IsString()
  templateId?: string;
}

export class UpdateNotePageDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  icon?: string;

  @IsOptional()
  @IsString()
  coverUrl?: string;

  @IsOptional()
  @IsString()
  parentId?: string | null;

  @IsOptional()
  @IsBoolean()
  isFavorite?: boolean;

  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}
