import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, IsUrl, ValidateNested } from 'class-validator';
import {
  CvEducationInputDto,
  CvExperienceInputDto,
  CvPublicationInputDto,
  CvSkillInputDto
} from './update-cv.dto';

export class ImportOrcidDto {
  @IsOptional()
  @IsString()
  orcidId?: string;
}

export class ImportLinkedinDto {
  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false }, { message: 'linkedin_url_invalid' })
  linkedinUrl?: string;

  @IsOptional()
  @IsString()
  headline?: string;

  @IsOptional()
  @IsString()
  affiliation?: string;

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
  @IsString()
  @IsUrl({ require_tld: false }, { message: 'researchgate_url_invalid' })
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
