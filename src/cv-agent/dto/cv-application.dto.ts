import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  ValidateNested
} from 'class-validator';
import { CvApplicationStatus } from '../schemas/cv-application.schema';

const statuses: CvApplicationStatus[] = ['draft', 'generated', 'reviewed', 'sent', 'archived'];
const languages = ['fr', 'en'] as const;

export class AnalyzeCvApplicationDto {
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
  @Length(50, 200000)
  offerText!: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  selector?: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  variant?: string;

  @IsOptional()
  @IsIn(languages)
  cvLang?: 'fr' | 'en';

  @IsOptional()
  @IsBoolean()
  includeLetter?: boolean;

  @IsOptional()
  @IsIn(languages)
  letterLang?: 'fr' | 'en';
}

export class CvAgentAnswerDto {
  @IsOptional()
  @IsInt()
  questionId?: number;

  @IsString()
  @Length(1, 2000)
  question!: string;

  @IsString()
  @Length(1, 12000)
  answer!: string;
}

export class AnswerCvApplicationDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CvAgentAnswerDto)
  answers!: CvAgentAnswerDto[];

  @IsOptional()
  @IsString()
  @Length(1, 200)
  selector?: string;
}

export class GenerateCvApplicationDto {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  selector?: string;

  @IsOptional()
  @IsIn(languages)
  cvLang?: 'fr' | 'en';

  @IsOptional()
  @IsBoolean()
  includeLetter?: boolean;

  @IsOptional()
  @IsIn(languages)
  letterLang?: 'fr' | 'en';
}

export class ReviseCvApplicationDto extends GenerateCvApplicationDto {
  @IsString()
  @Length(1, 12000)
  instruction!: string;
}

export class ChatCvAgentDto {
  @IsString()
  @Length(1, 12000)
  message!: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  selector?: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  runId?: string;
}

export class ProposePublicCvProfileDto {
  @IsOptional()
  @IsString()
  @Length(0, 12000)
  instruction?: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  selector?: string;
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
