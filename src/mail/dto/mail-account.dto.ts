import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsOptional, IsString, IsNumber } from 'class-validator';

export class CreateImapAccountDto {
  @IsOptional()
  @IsString()
  label?: string;

  @IsEmail()
  email!: string;

  @IsString()
  username!: string;

  @IsString()
  password!: string;

  @IsString()
  imapHost!: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  imapPort?: number;

  @IsOptional()
  @IsBoolean()
  imapSecure?: boolean;

  @IsString()
  smtpHost!: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  smtpPort?: number;

  @IsOptional()
  @IsBoolean()
  smtpSecure?: boolean;

  @IsOptional()
  @IsString()
  smtpUsername?: string;

  @IsOptional()
  @IsString()
  smtpPassword?: string;
}
