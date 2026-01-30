import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthSessionDto, MeDto } from 'personal-cloud-shared';
import { Request } from 'express';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RefreshAuthGuard } from './refresh-auth.guard';
import { ForgotPasswordRequestDto, LoginDto, RefreshDto, RegisterDto, ResetPasswordDto } from './dto/auth-request.dto';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  async register(@Body() body: RegisterDto, @Req() req: Request): Promise<AuthSessionDto> {
    return this.authService.register(body, { userAgent: req.headers['user-agent'], ip: req.ip });
  }

  @Post('login')
  async login(@Body() body: LoginDto, @Req() req: Request): Promise<AuthSessionDto> {
    return this.authService.login(body, { userAgent: req.headers['user-agent'], ip: req.ip });
  }

  @UseGuards(RefreshAuthGuard)
  @Post('refresh')
  async refresh(
    @CurrentUser() user: { userId: string },
    @Body() body: RefreshDto,
    @Req() req: Request
  ): Promise<AuthSessionDto> {
    return this.authService.refresh(user.userId, body.refreshToken, { userAgent: req.headers['user-agent'], ip: req.ip });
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
