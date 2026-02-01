import { IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator';

export class CreateNoteTemplateDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsObject()
  pageSkeleton!: Record<string, unknown>;
}

export class CreatePageFromTemplateDto {
  @IsOptional()
  @IsString()
  parentId?: string;
}
