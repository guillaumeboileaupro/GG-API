import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  ValidateNested
} from 'class-validator';

const sources = ['orcid', 'rg', 'linkedin', 'manual'] as const;

export class CvSectionsVisibilityInputDto {
  @IsOptional()
  @IsBoolean()
  about?: boolean;

  @IsOptional()
  @IsBoolean()
  experience?: boolean;

  @IsOptional()
  @IsBoolean()
  publications?: boolean;

  @IsOptional()
  @IsBoolean()
  education?: boolean;

  @IsOptional()
  @IsBoolean()
  skills?: boolean;

  @IsOptional()
  @IsBoolean()
  contact?: boolean;
}

export class CvSourceSettingsInputDto {
  @IsOptional()
  @IsBoolean()
  orcid?: boolean;

  @IsOptional()
  @IsBoolean()
  linkedin?: boolean;

  @IsOptional()
  @IsBoolean()
  researchgate?: boolean;
}

export class CvLinksInputDto {
  @IsOptional()
  @IsString()
  @Length(0, 64)
  orcidId?: string;

  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false }, { message: 'linkedin_url_invalid' })
  linkedinUrl?: string;

  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false }, { message: 'researchgate_url_invalid' })
  researchGateUrl?: string;

  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false }, { message: 'github_url_invalid' })
  githubUrl?: string;

  @IsOptional()
  @IsString()
  @Length(0, 160)
  email?: string;
}

export class CvExperienceInputDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  @Length(1, 180)
  title!: string;

  @IsOptional()
  @IsString()
  @Length(0, 180)
  organization?: string;

  @IsOptional()
  @IsString()
  @Length(0, 24)
  startDate?: string;

  @IsOptional()
  @IsString()
  @Length(0, 24)
  endDate?: string;

  @IsOptional()
  @IsString()
  @Length(0, 2000)
  description?: string;

  @IsOptional()
  @IsString()
  @Length(0, 600)
  @IsUrl({ require_tld: false }, { message: 'experience_logo_url_invalid' })
  logoUrl?: string;

  @IsOptional()
  @IsIn(sources)
  source?: (typeof sources)[number];

  @IsOptional()
  @IsBoolean()
  hidden?: boolean;
}

export class CvEducationInputDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  @Length(1, 180)
  degree!: string;

  @IsOptional()
  @IsString()
  @Length(0, 180)
  institution?: string;

  @IsOptional()
  @IsString()
  @Length(0, 24)
  year?: string;

  @IsOptional()
  @IsString()
  @Length(0, 600)
  @IsUrl({ require_tld: false }, { message: 'education_logo_url_invalid' })
  logoUrl?: string;

  @IsOptional()
  @IsIn(sources)
  source?: (typeof sources)[number];

  @IsOptional()
  @IsBoolean()
  hidden?: boolean;
}

export class CvPublicationInputDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  @Length(1, 300)
  title!: string;

  @IsOptional()
  @IsString()
  @Length(0, 180)
  venue?: string;

  @IsOptional()
  @IsString()
  @Length(0, 24)
  year?: string;

  @IsOptional()
  @IsString()
  @Length(0, 160)
  doi?: string;

  @IsOptional()
  @IsString()
  @Length(0, 600)
  url?: string;

  @IsOptional()
  @IsIn(sources)
  source?: (typeof sources)[number];

  @IsOptional()
  @IsBoolean()
  hidden?: boolean;
}

export class CvSkillInputDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  @Length(1, 100)
  name!: string;

  @IsOptional()
  @IsString()
  @Length(0, 80)
  level?: string;

  @IsOptional()
  @IsIn(sources)
  source?: (typeof sources)[number];

  @IsOptional()
  @IsBoolean()
  hidden?: boolean;
}

export class UpdateCvProfileDto {
  @IsOptional()
  @IsString()
  @Length(2, 80)
  slug?: string;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @IsString()
  @Length(0, 180)
  fullName?: string;

  @IsOptional()
  @IsString()
  @Length(0, 180)
  headline?: string;

  @IsOptional()
  @IsString()
  @Length(0, 180)
  affiliation?: string;

  @IsOptional()
  @IsString()
  @Length(0, 3000)
  bio?: string;

  @IsOptional()
  @IsString()
  @Length(2, 5)
  language?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CvSectionsVisibilityInputDto)
  sectionsVisibility?: CvSectionsVisibilityInputDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CvSourceSettingsInputDto)
  sourceSettings?: CvSourceSettingsInputDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CvLinksInputDto)
  links?: CvLinksInputDto;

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
  @Type(() => CvPublicationInputDto)
  publications?: CvPublicationInputDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CvSkillInputDto)
  skills?: CvSkillInputDto[];

  // Legacy compatibility fields
  @IsOptional()
  @IsString()
  @Length(0, 180)
  title?: string;

  @IsOptional()
  @IsString()
  @Length(0, 3000)
  content?: string;

  @IsOptional()
  @IsString()
  @Length(0, 3000)
  summary?: string;
}
