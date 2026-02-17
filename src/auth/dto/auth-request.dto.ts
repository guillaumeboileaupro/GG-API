import { IsEmail, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import type { LoginRequestDto, RefreshRequestDto, RegisterRequestDto } from 'personal-cloud-shared';

export class RegisterDto implements RegisterRequestDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(6)
  password!: string;

  @IsString()
  displayName!: string;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsString()
  phone?: string;
}

export class LoginDto implements LoginRequestDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

export class RefreshDto implements RefreshRequestDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}

export class ForgotPasswordRequestDto {
  @IsEmail()
  email!: string;

  @IsOptional()
  @IsIn(['email', 'code', 'both'])
  mode?: 'email' | 'code' | 'both';
}

export class ResetPasswordDto {
  @IsOptional()
  @IsString()
  token?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  code?: string;

  @IsString()
  @MinLength(6)
  newPassword!: string;
}
