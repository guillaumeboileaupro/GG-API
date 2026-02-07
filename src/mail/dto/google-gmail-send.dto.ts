import { IsEmail, IsOptional, IsString } from 'class-validator';

export class GoogleGmailSendDto {
  @IsEmail()
  to!: string;

  @IsString()
  subject!: string;

  @IsOptional()
  @IsString()
  text?: string;

  @IsOptional()
  @IsString()
  html?: string;
}
