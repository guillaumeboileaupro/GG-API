import { IsArray, IsBoolean, IsEmail, IsOptional, IsString } from 'class-validator';

export class MailReplyDto {
  @IsString()
  threadId!: string;

  @IsOptional()
  @IsString()
  messageId?: string;

  @IsOptional()
  @IsBoolean()
  replyAll?: boolean;

  @IsOptional()
  @IsEmail({}, { each: true })
  @IsArray()
  to?: string[];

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
