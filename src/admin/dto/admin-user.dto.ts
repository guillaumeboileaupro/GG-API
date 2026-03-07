import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEmail, IsIn, IsOptional, IsString, ValidateNested } from 'class-validator';

export class AdminUserFeatureFlagsDto {
  @IsOptional()
  @IsBoolean()
  drive?: boolean;

  @IsOptional()
  @IsBoolean()
  files?: boolean;

  @IsOptional()
  @IsBoolean()
  photos?: boolean;

  @IsOptional()
  @IsBoolean()
  media?: boolean;

  @IsOptional()
  @IsBoolean()
  albums?: boolean;

  @IsOptional()
  @IsBoolean()
  shares?: boolean;

  @IsOptional()
  @IsBoolean()
  storage?: boolean;

  @IsOptional()
  @IsBoolean()
  calendar?: boolean;

  @IsOptional()
  @IsBoolean()
  weather?: boolean;

  @IsOptional()
  @IsBoolean()
  passwordManager?: boolean;

  @IsOptional()
  @IsBoolean()
  notes?: boolean;

  @IsOptional()
  @IsBoolean()
  mail?: boolean;

  @IsOptional()
  @IsBoolean()
  contacts?: boolean;

  @IsOptional()
  @IsBoolean()
  cv?: boolean;

  @IsOptional()
  @IsBoolean()
  monitoring?: boolean;
}

export class AdminUserCreateDto {
  @IsString()
  name!: string;

  @IsEmail()
  email!: string;

  @IsOptional()
  @IsIn(['admin', 'user'])
  role?: 'admin' | 'user';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  groupIds?: string[];

  @IsString()
  password!: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => AdminUserFeatureFlagsDto)
  featureFlags?: AdminUserFeatureFlagsDto;
}

export class AdminUserUpdateDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsIn(['admin', 'user'])
  role?: 'admin' | 'user';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  groupIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => AdminUserFeatureFlagsDto)
  featureFlags?: AdminUserFeatureFlagsDto;
}
