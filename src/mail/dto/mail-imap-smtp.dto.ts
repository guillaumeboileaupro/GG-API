import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsNumber, IsOptional, IsString, ValidateNested } from 'class-validator';

export class ImapSmtpConfigDto {
  @IsString()
  host!: string;

  @IsNumber()
  @Type(() => Number)
  port!: number;

  @IsBoolean()
  @Type(() => Boolean)
  secure!: boolean;

  @IsString()
  username!: string;

  @IsString()
  password!: string;
}

export class ImapSmtpTestDto {
  @ValidateNested()
  @Type(() => ImapSmtpConfigDto)
  imap!: ImapSmtpConfigDto;

  @ValidateNested()
  @Type(() => ImapSmtpConfigDto)
  smtp!: ImapSmtpConfigDto;
}

export class ImapSmtpCreateDto {
  @IsOptional()
  @IsString()
  label?: string;

  @IsEmail()
  email!: string;

  @ValidateNested()
  @Type(() => ImapSmtpConfigDto)
  imap!: ImapSmtpConfigDto;

  @ValidateNested()
  @Type(() => ImapSmtpConfigDto)
  smtp!: ImapSmtpConfigDto;
}
