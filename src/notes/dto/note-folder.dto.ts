import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CreateNoteFolderDto {
  @IsString()
  name!: string;
}

export class UpdateNoteFolderDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  order?: number;
}
