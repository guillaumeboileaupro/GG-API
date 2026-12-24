import { Body, Controller, Get, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthSessionDto, MeDto } from 'gg-shared';
import { Request, Response } from 'express';
import { CurrentUser } from '../common/current-user.decorator';
import { Public } from '../common/public.decorator';
import { appConfig } from '../common/config';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { JwtService } from '@nestjs/jwt';
import {
  DisableMfaDto,
  EnableMfaDto,
  ForgotPasswordRequestDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto
} from './dto/auth-request.dto';
import { JwtPayload } from './jwt.strategy';

const REFRESH_COOKIE = 'pc_rt';
const REFRESH_COOKIE_PATH = '/';
const LEGACY_REFRESH_COOKIE_PATH = '/auth/refresh';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService, private readonly jwtService: JwtService) {}

  @Public()
  @Post('register')
  @ApiOperation({ summary: 'Register a new account', description: 'Creates the account and starts a session; refresh token is set as an httpOnly cookie.' })
  @ApiResponse({ status: 201, description: 'Account created, session returned.' })
  @ApiResponse({ status: 409, description: 'Email already registered.' })
  async register(
    @Body() body: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<AuthSessionDto> {
    const session = await this.authService.register(body, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
      requestId: this.getRequestId(req)
    });
    this.setRefreshCookie(req, res, session.token?.refreshToken);
    return this.stripRefreshToken(session);
  }

  @Public()
  @Post('login')
  @ApiOperation({ summary: 'Log in', description: 'Rate-limited. Returns an access token and sets the refresh token as an httpOnly cookie. May require an MFA code for admin accounts.' })
  @ApiResponse({ status: 201, description: 'Session returned.' })
  @ApiResponse({ status: 401, description: 'Invalid credentials, disabled account, or missing/invalid MFA code.' })
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<AuthSessionDto> {
    const session = await this.authService.login(body, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
      requestId: this.getRequestId(req)
    });
    this.setRefreshCookie(req, res, session.token?.refreshToken);
    return this.stripRefreshToken(session);
  }

  @Public()
  @Post('refresh')
  @ApiOperation({ summary: 'Rotate the access/refresh token pair', description: 'Reads the refresh token from the httpOnly cookie (or Authorization header as fallback) and issues a new session.' })
  @ApiResponse({ status: 201, description: 'New session returned.' })
  @ApiResponse({ status: 401, description: 'Missing, invalid, or expired refresh token; or disabled account.' })
  async refresh(
    @Body() body: Partial<RefreshDto>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<AuthSessionDto> {
    const refreshToken = this.extractRefreshToken(req);
    if (!refreshToken) {
      this.clearRefreshCookie(req, res);
      throw new UnauthorizedException('Missing refresh token');
    }
    const decoded = this.decodeRefreshPayload(refreshToken);
    if (!decoded?.sub) {
      this.clearRefreshCookie(req, res);
      throw new UnauthorizedException('Invalid refresh token');
    }
    try {
      const session = await this.authService.refresh(decoded.sub, refreshToken, {
        userAgent: req.headers['user-agent'],
        ip: req.ip,
        requestId: this.getRequestId(req)
      });
      this.setRefreshCookie(req, res, session.token?.refreshToken);
      return this.stripRefreshToken(session);
    } catch (error) {
      this.clearRefreshCookie(req, res);
      throw error;
    }
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('logout')
  async logout(
    @CurrentUser() user: { userId: string },
    @Body() body: Partial<RefreshDto>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<{ ok: true }> {
    const refreshToken = this.extractRefreshToken(req);
    await this.authService.logout(user.userId, refreshToken || undefined);
    this.clearRefreshCookie(req, res);
    return { ok: true };
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Get('me')
  async me(@CurrentUser() user: { userId: string }): Promise<MeDto> {
    return this.authService.getMe(user.userId);
  }

  @Public()
  @Post('forgot/request')
  @ApiOperation({ summary: 'Request a password reset', description: 'Always responds the same way whether or not the email exists, to avoid account enumeration.' })
  @ApiResponse({ status: 201, description: 'Reset request accepted (email/response is generic by design).' })
  async requestPasswordReset(@Body() body: ForgotPasswordRequestDto) {
    return this.authService.requestPasswordReset(body.email, body.mode ?? 'both');
  }

  @Public()
  @Post('forgot/confirm')
  @ApiOperation({ summary: 'Confirm a password reset', description: 'Completes the reset using the token sent by email/SMS.' })
  @ApiResponse({ status: 201, description: 'Password updated.' })
  @ApiResponse({ status: 401, description: 'Invalid or expired reset token.' })
  async confirmPasswordReset(@Body() body: ResetPasswordDto) {
    return this.authService.resetPassword(body);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('mfa/setup')
  async setupMfa(@CurrentUser() user: { userId: string }) {
    return this.authService.setupMfa(user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('mfa/enable')
  async enableMfa(@CurrentUser() user: { userId: string }, @Body() body: EnableMfaDto) {
    return this.authService.enableMfa(user.userId, body.code);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('mfa/disable')
  async disableMfa(@CurrentUser() user: { userId: string }, @Body() body: DisableMfaDto) {
    return this.authService.disableMfa(user.userId, body);
  }

  private decodeRefreshPayload(refreshToken: string | null): JwtPayload | null {
    if (!refreshToken) {
      return null;
    }
    try {
      return this.jwtService.verify<JwtPayload>(refreshToken, {
        secret: appConfig.refreshSecret,
        issuer: appConfig.refreshIssuer,
        audience: appConfig.refreshAudience,
        clockTolerance: appConfig.jwtClockToleranceSec
      });
    } catch {
      return null;
    }
  }

  private stripRefreshToken(session: AuthSessionDto): AuthSessionDto {
    const sanitized: AuthSessionDto = {
      ...session,
      token: {
        ...session.token
      }
    };
    delete sanitized.token.refreshToken;
    return sanitized;
  }

  private setRefreshCookie(req: Request, res: Response, refreshToken?: string): void {
    if (!refreshToken) {
      return;
    }

    const options = this.refreshCookieBaseOptions(req);
    this.clearRefreshCookieByPath(req, res, LEGACY_REFRESH_COOKIE_PATH);
    res.cookie(REFRESH_COOKIE, refreshToken, {
      ...options,
      maxAge: appConfig.refreshExpiresIn * 1000,
      path: REFRESH_COOKIE_PATH
    });
  }

  private clearRefreshCookie(req: Request, res: Response): void {
    this.clearRefreshCookieByPath(req, res, REFRESH_COOKIE_PATH);
    this.clearRefreshCookieByPath(req, res, LEGACY_REFRESH_COOKIE_PATH);
  }

  private extractRefreshToken(req: Request): string | null {
    const cookies = (req as Request & { cookies?: Record<string, string | undefined> }).cookies;
    const fromCookie = (cookies?.[REFRESH_COOKIE] || '').trim();
    if (fromCookie) {
      return fromCookie;
    }
    const authHeader = req.headers.authorization;
    const authValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    if (typeof authValue === 'string' && authValue.toLowerCase().startsWith('bearer ')) {
      const token = authValue.slice(7).trim();
      if (token) return token;
    }
    return null;
  }

  private isSecureCookie(req: Request): boolean {
    if (appConfig.isProd) {
      return true;
    }
    const forwardedProto = req.headers['x-forwarded-proto'];
    const raw = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
    if (typeof raw !== 'string') {
      return false;
    }
    const proto = raw.split(',')[0]?.trim().toLowerCase();
    return proto === 'https';
  }

  private refreshCookieBaseOptions(req: Request): { httpOnly: true; secure: boolean; sameSite: 'strict' } {
    return {
      httpOnly: true,
      secure: this.isSecureCookie(req),
      sameSite: 'strict'
    };
  }

  private clearRefreshCookieByPath(req: Request, res: Response, path: string): void {
    res.clearCookie(REFRESH_COOKIE, {
      ...this.refreshCookieBaseOptions(req),
      path
    });
  }

  private getRequestId(req: Request): string | undefined {
    const requestId = (req as Request & { requestId?: JsonValue }).requestId;
    return typeof requestId === 'string' && requestId.trim() ? requestId.trim() : undefined;
  }
}
