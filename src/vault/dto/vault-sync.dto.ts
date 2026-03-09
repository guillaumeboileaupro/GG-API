import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  VaultwardenSyncPrepareRequestDto as SharedVaultwardenSyncPrepareRequestDto,
  VaultwardenSyncRunRequestDto as SharedVaultwardenSyncRunRequestDto
} from 'personal-cloud-shared';

export class VaultSyncPrepareRequestDto implements SharedVaultwardenSyncPrepareRequestDto {
  @IsOptional()
  @IsIn(['all', 'pending'])
  mode?: 'all' | 'pending';
}

export class VaultSyncRunRequestDto implements SharedVaultwardenSyncRunRequestDto {
  @IsOptional()
  @IsIn(['all', 'pending'])
  mode?: 'all' | 'pending';

  @IsOptional()
  @IsString()
  @MaxLength(16_000_000)
  pullCsv?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  pullFilename?: string;
}
