import { IsEmail, IsIn, IsOptional, IsString, Matches, MinLength, ValidateIf } from 'class-validator';
import type { LoginRequestDto, RefreshRequestDto, RegisterRequestDto } from 'personal-cloud-shared';

const strongPasswordPattern = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).+$/;

export class RegisterDto implements RegisterRequestDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(10)
  @Matches(strongPasswordPattern, {
    message: 'password must contain upper, lower, number and special character'
  })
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
  @ValidateIf((o: ResetPasswordDto) => !(o.email && o.code))
  @IsString()
  token?: string;

  @ValidateIf((o: ResetPasswordDto) => !o.token)
  @IsEmail()
  email?: string;

  @ValidateIf((o: ResetPasswordDto) => !o.token)
  @IsString()
  code?: string;

  @IsString()
  @MinLength(10)
  @Matches(strongPasswordPattern, {
    message: 'newPassword must contain upper, lower, number and special character'
  })
  newPassword!: string;
}
