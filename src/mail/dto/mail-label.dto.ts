import { IsOptional, IsString } from 'class-validator';

export class MailLabelDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  messageListVisibility?: string;

  @IsOptional()
  @IsString()
  labelListVisibility?: string;
}
