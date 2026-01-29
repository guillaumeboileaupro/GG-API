import { IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateWelcomeLocationDto {
  @IsString()
  name!: string;

  @IsNumber()
  lat!: number;

  @IsNumber()
  lon!: number;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  timezone?: string;
}
