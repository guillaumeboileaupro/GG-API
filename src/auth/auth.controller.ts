import { Body, Controller, Get, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthSessionDto, MeDto } from 'personal-cloud-shared';
import { Request } from 'express';
import { CurrentUser } from '../common/current-user.decorator';
import { appConfig } from '../common/config';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { JwtService } from '@nestjs/jwt';
import { ForgotPasswordRequestDto, LoginDto, RefreshDto, RegisterDto, ResetPasswordDto } from './dto/auth-request.dto';
import { JwtPayload } from './jwt.strategy';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService, private readonly jwtService: JwtService) {}

  @Post('register')
  async register(@Body() body: RegisterDto, @Req() req: Request): Promise<AuthSessionDto> {
    return this.authService.register(body, { userAgent: req.headers['user-agent'], ip: req.ip });
  }

  @Post('login')
  async login(@Body() body: LoginDto, @Req() req: Request): Promise<AuthSessionDto> {
    return this.authService.login(body, { userAgent: req.headers['user-agent'], ip: req.ip });
  }

  @Post('refresh')
  async refresh(
    @Body() body: RefreshDto,
    @Req() req: Request
  ): Promise<AuthSessionDto> {
    if (!body.refreshToken) {
      throw new UnauthorizedException('Missing refresh token');
    }
    let decoded: JwtPayload | null = null;
    try {
      decoded = this.jwtService.verify<JwtPayload>(body.refreshToken, {
        secret: appConfig.refreshSecret,
        issuer: appConfig.refreshIssuer,
        audience: appConfig.refreshAudience,
        clockTolerance: appConfig.jwtClockToleranceSec
      });
    } catch {
      decoded = null;
    }
    if (!decoded?.sub) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    return this.authService.refresh(decoded.sub, body.refreshToken, { userAgent: req.headers['user-agent'], ip: req.ip });
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('logout')
  async logout(
    @CurrentUser() user: { userId: string },
    @Body() body: Partial<RefreshDto>
  ): Promise<{ ok: true }> {
    return this.authService.logout(user.userId, body?.refreshToken);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Get('me')
  async me(@CurrentUser() user: { userId: string }): Promise<MeDto> {
    return this.authService.getMe(user.userId);
  }

  @Post('forgot/request')
  async requestPasswordReset(@Body() body: ForgotPasswordRequestDto) {
    return this.authService.requestPasswordReset(body.email, body.mode ?? 'both');
  }

  @Post('forgot/confirm')
  async confirmPasswordReset(@Body() body: ResetPasswordDto) {
    return this.authService.resetPassword(body);
  }
}
