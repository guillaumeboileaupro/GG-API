import { IsBoolean, IsNotEmpty, IsOptional, IsString, Length } from 'class-validator';

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;

  @IsString()
  @Length(10, 128)
  newPassword!: string;
}

export class RevokeSessionDto {
  @IsString()
  @IsNotEmpty()
  sessionId!: string;
}

export class RevokeAllSessionsDto {
  @IsOptional()
  @IsBoolean()
  keepCurrent?: boolean;
}

export class DeleteAccountDto {
  @IsString()
  @IsNotEmpty()
  confirm!: string;
}
