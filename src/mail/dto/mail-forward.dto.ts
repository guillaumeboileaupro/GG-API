import { IsArray, IsEmail, IsOptional, IsString } from 'class-validator';

export class MailForwardDto {
  @IsString()
  messageId!: string;

  @IsEmail({}, { each: true })
  @IsArray()
  to!: string[];

  @IsOptional()
  @IsEmail({}, { each: true })
  @IsArray()
  cc?: string[];

  @IsOptional()
  @IsEmail({}, { each: true })
  @IsArray()
  bcc?: string[];

  @IsOptional()
  @IsString()
  subject?: string;

  @IsOptional()
  @IsString()
  bodyText?: string;

  @IsOptional()
  @IsString()
  bodyHtml?: string;

  @IsOptional()
  @IsArray()
  attachmentIds?: string[];
}
