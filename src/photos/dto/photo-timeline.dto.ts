import { Transform, Type } from 'class-transformer';
import { IsInt, IsISO8601, IsOptional, Max, Min } from 'class-validator';

const emptyToUndefined = (value: JsonValue) => (value === '' ? undefined : value);

export class PhotoTimelineQueryDto {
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

  @IsOptional()
  @IsISO8601()
  @Transform(({ value }) => emptyToUndefined(value))
  fromDate?: string;

  @IsOptional()
  @IsISO8601()
  @Transform(({ value }) => emptyToUndefined(value))
  toDate?: string;
}
