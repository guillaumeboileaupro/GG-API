import { IsDateString, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CalendarSearchQueryDto {
  @IsString()
  @IsNotEmpty()
  q!: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
