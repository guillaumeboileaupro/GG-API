import { Type } from 'class-transformer';
import { IsArray, IsEnum, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Min } from 'class-validator';
import { NoteBlockType } from '../schemas/note-block.schema';

export class CreateNoteBlockDto {
  @IsEnum([
    'paragraph',
    'heading1',
    'heading2',
    'heading3',
    'bulleted_list',
    'numbered_list',
    'todo',
    'quote',
    'code',
    'divider',
    'callout',
    'toggle',
    'image',
    'file',
    'embed'
  ])
  type!: NoteBlockType;

  @IsOptional()
  @IsObject()
  props?: Record<string, JsonValue>;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  order?: number;

  @IsOptional()
  @IsString()
  parentBlockId?: string | null;
}

export class UpdateNoteBlockDto {
  @IsOptional()
  @IsEnum([
    'paragraph',
    'heading1',
    'heading2',
    'heading3',
    'bulleted_list',
    'numbered_list',
    'todo',
    'quote',
    'code',
    'divider',
    'callout',
    'toggle',
    'image',
    'file',
    'embed'
  ])
  type?: NoteBlockType;

  @IsOptional()
  @IsObject()
  props?: Record<string, JsonValue>;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  order?: number;

  @IsOptional()
  @IsString()
  parentBlockId?: string | null;
}

export class ReorderMoveDto {
  @IsString()
  @IsNotEmpty()
  blockId!: string;

  @Type(() => Number)
  @IsInt()
  order!: number;

  @IsOptional()
  @IsString()
  parentBlockId?: string | null;
}

export class ReorderBlocksDto {
  @IsString()
  @IsNotEmpty()
  pageId!: string;

  @IsArray()
  moves!: ReorderMoveDto[];
}
