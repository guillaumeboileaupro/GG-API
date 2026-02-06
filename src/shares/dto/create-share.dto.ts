import { IsEnum, IsOptional, IsString } from 'class-validator';

export enum ShareTargetType {
  Note = 'note',
  File = 'file',
  Folder = 'folder',
  Image = 'image',
  Calendar = 'calendar',
  Album = 'album'
}

export class CreateShareDto {
  @IsEnum(ShareTargetType)
  targetType!: ShareTargetType;

  @IsString()
  targetId!: string;

  @IsOptional()
  @IsString()
  expiresAt?: string | null;
}
