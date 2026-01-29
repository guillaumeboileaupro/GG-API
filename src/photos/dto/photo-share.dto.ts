import { Type } from 'class-transformer';
import { IsBoolean } from 'class-validator';

export class PhotoShareDto {
  @Type(() => Boolean)
  @IsBoolean()
  isPublic!: boolean;
}
