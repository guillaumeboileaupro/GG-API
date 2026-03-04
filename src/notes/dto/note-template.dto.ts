import { IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator';

export class CreateNoteTemplateDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsObject()
  pageSkeleton!: Record<string, JsonValue>;
}

export class CreatePageFromTemplateDto {
  @IsOptional()
  @IsString()
  parentId?: string;
}
