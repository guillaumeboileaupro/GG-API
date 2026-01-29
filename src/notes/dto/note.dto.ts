import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf
} from 'class-validator';

export enum NoteContentType {
  Plain = 'plain',
  Markdown = 'markdown'
}

export enum NoteState {
  Active = 'active',
  Archived = 'archived',
  Trash = 'trash'
}

export enum NoteSort {
  UpdatedAt = 'updatedAt',
  CreatedAt = 'createdAt'
}

export class CreateNoteDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsEnum(NoteContentType)
  contentType?: NoteContentType;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(20)
  tags?: string[];

  @IsOptional()
  @IsString()
  folderId?: string | null;
}

export class UpdateNoteDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsEnum(NoteContentType)
  contentType?: NoteContentType;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(20)
  tags?: string[];

  @IsOptional()
  @ValidateIf((_, value) => value === null || typeof value === 'string')
  folderId?: string | null;

  @IsOptional()
  @IsBoolean()
  isPinned?: boolean;

  @IsOptional()
  @IsBoolean()
  isFavorite?: boolean;

  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}

export class NotesQueryDto {
  @IsOptional()
  @IsEnum(NoteState)
  state?: NoteState;

  @IsOptional()
  @IsString()
  folderId?: string;

  @IsOptional()
  @IsString()
  tag?: string;

  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;

  @IsOptional()
  @IsEnum(NoteSort)
  sort?: NoteSort;
}

export class NoteTagsQueryDto {
  @IsOptional()
  @IsEnum(NoteState)
  state?: NoteState;
}
