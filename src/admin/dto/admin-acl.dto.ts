import { IsIn, IsOptional, IsString } from 'class-validator';

export class AdminAclCreateDto {
  @IsIn(['nas', 'ftp', 'local', 'module'])
  targetType!: 'nas' | 'ftp' | 'local' | 'module';

  @IsOptional()
  @IsString()
  targetId?: string | null;

  @IsIn(['group', 'user'])
  subjectType!: 'group' | 'user';

  @IsString()
  subjectId!: string;

  @IsIn(['read', 'write', 'deny'])
  permission!: 'read' | 'write' | 'deny';
}

export class AdminAclUpdateDto {
  @IsOptional()
  @IsIn(['nas', 'ftp', 'local', 'module'])
  targetType?: 'nas' | 'ftp' | 'local' | 'module';

  @IsOptional()
  @IsString()
  targetId?: string | null;

  @IsOptional()
  @IsIn(['group', 'user'])
  subjectType?: 'group' | 'user';

  @IsOptional()
  @IsString()
  subjectId?: string;

  @IsOptional()
  @IsIn(['read', 'write', 'deny'])
  permission?: 'read' | 'write' | 'deny';
}
