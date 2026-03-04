import { Transform, Type } from 'class-transformer';
import { IsArray, IsEmail, IsOptional, IsString, Length, ValidateNested } from 'class-validator';
import {
  CvEducationInputDto,
  CvExperienceInputDto,
  CvPublicationInputDto,
  CvSkillInputDto
} from './update-cv.dto';

const normalizeProfileUrlInput = (value: JsonValue): string | undefined => {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;
  if (/^[a-z]+:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
};

export class ImportOrcidDto {
  @IsOptional()
  @IsString()
  orcidId?: string;
}

export class ImportLinkedinDto {
  @IsOptional()
  @Transform(({ value }) => normalizeProfileUrlInput(value))
  @IsString()
  @Length(0, 1000)
  linkedinUrl?: string;

  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  headline?: string;

  @IsOptional()
  @IsString()
  affiliation?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CvExperienceInputDto)
  experiences?: CvExperienceInputDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CvEducationInputDto)
  education?: CvEducationInputDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CvSkillInputDto)
  skills?: CvSkillInputDto[];
}

export class ImportResearchGateDto {
  @IsOptional()
  @Transform(({ value }) => normalizeProfileUrlInput(value))
  @IsString()
  @Length(0, 1000)
  researchGateUrl?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CvPublicationInputDto)
  publications?: CvPublicationInputDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CvPublicationInputDto)
  projects?: CvPublicationInputDto[];
}
