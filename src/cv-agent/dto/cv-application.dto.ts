import { IsIn, IsOptional, IsString, IsUrl, Length } from 'class-validator';
import { CvApplicationStatus } from '../schemas/cv-application.schema';

const statuses: CvApplicationStatus[] = ['draft', 'generated', 'reviewed', 'sent', 'archived'];

export class GenerateCvApplicationDto {
  @IsString()
  @Length(1, 180)
  company!: string;

  @IsString()
  @Length(1, 180)
  role!: string;

  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false }, { message: 'offer_url_invalid' })
  offerUrl?: string;

  @IsString()
  @Length(50, 30000)
  offerText!: string;

  @IsOptional()
  @IsString()
  @Length(2, 5)
  language?: string;
}

export class ChatCvAgentDto {
  @IsString()
  @Length(1, 10000)
  message!: string;
}

export class ProposePublicCvProfileDto {
  @IsOptional()
  @IsString()
  @Length(0, 10000)
  instruction?: string;
}

export class UpdateCvApplicationDto {
  @IsOptional()
  @IsIn(statuses)
  status?: CvApplicationStatus;

  @IsOptional()
  @IsString()
  @Length(0, 5000)
  notes?: string;
}
