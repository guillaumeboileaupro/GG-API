import { Controller, Get, Logger, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { Public } from '../common/public.decorator';
import { appConfig } from '../common/config';
import { MailAccountsService } from './mail-accounts.service';
import { GoogleMailAuthService } from './google.service';

const extractOauthReason = (error: JsonValue): string => {
  if (!error || typeof error !== 'object') {
    return 'google_oauth_start_failed';
  }
  const record = error as Record<string, JsonValue>;
  const response = record['response'];
  if (response && typeof response === 'object') {
    const responseRecord = response as Record<string, JsonValue>;
    const responseError = responseRecord['error'];
    if (typeof responseError === 'string' && responseError.trim()) return responseError;
    const responseMessage = responseRecord['message'];
    if (typeof responseMessage === 'string' && responseMessage.trim()) return responseMessage;
  }
  return 'google_oauth_start_failed';
};

@ApiTags('auth')
@ApiBearerAuth()
@Controller('auth/google')
export class AuthGoogleController {
  private readonly logger = new Logger(AuthGoogleController.name);

  constructor(
    private readonly googleAuth: GoogleMailAuthService,
    private readonly accounts: MailAccountsService
  ) {}

  @Get('start')
  @UseGuards(JwtAuthGuard)
  async start(@CurrentUser() user: { userId: string }, @Req() req: Request, @Res() res: Response) {
    const accepts = String(req.headers['accept'] ?? '');
    const accountPageBase = `${appConfig.frontendBaseUrl.replace(/\/+$/, '')}/compte`;
    try {
      const url = await this.googleAuth.createAuthUrl(user.userId);
      if (accepts.includes('text/html')) {
        return res.redirect(302, url);
      }
      return res.json({ url });
    } catch (error) {
      this.logger.warn(`Google OAuth start failed user=${user.userId}`);
      if (accepts.includes('text/html')) {
        const reason = extractOauthReason(error);
        const params = new URLSearchParams({ google: 'error', reason: String(reason) });
        return res.redirect(302, `${accountPageBase}?${params.toString()}`);
      }
      throw error;
    }
  }

  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'Google OAuth callback (auth.google)', description: 'Browser redirect target for Google — this is the URI registered as GOOGLE_REDIRECT_URI in the Google Cloud console. Not meant to be called directly; always redirects to the frontend account page.' })
  @ApiResponse({ status: 302, description: 'Redirect to the frontend account page with a ?google=... status query param.' })
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Res() res: Response,
    @Query('error') oauthError?: string,
    @Query('error_description') oauthErrorDescription?: string
  ) {
    const accountPageBase = `${appConfig.frontendBaseUrl.replace(/\/+$/, '')}/compte`;
    if (oauthError) {
      this.logger.warn(`Google OAuth callback error=${oauthError}`);
      const params = new URLSearchParams({
        google: 'error',
        reason: oauthError
      });
      if (oauthErrorDescription) {
        params.set('description', oauthErrorDescription);
      }
      return res.redirect(302, `${accountPageBase}?${params.toString()}`);
    }

    try {
      const result = await this.googleAuth.handleCallback(code, state);
      await this.accounts.upsertGmailAccount(result.ownerId, { googleSub: result.googleSub, email: result.email });
      const params = new URLSearchParams({
        google: 'connected'
      });
      return res.redirect(302, `${accountPageBase}?${params.toString()}`);
    } catch {
      this.logger.warn('Google OAuth callback failed');
      const params = new URLSearchParams({
        google: 'error',
        reason: 'oauth_callback_failed'
      });
      return res.redirect(302, `${accountPageBase}?${params.toString()}`);
    }
  }

  @Get('status')
  @UseGuards(JwtAuthGuard)
  async status(@CurrentUser() user: { userId: string }) {
    return this.googleAuth.getStatus(user.userId);
  }

  @Post('disconnect')
  @UseGuards(JwtAuthGuard)
  async disconnect(@CurrentUser() user: { userId: string }) {
    return this.googleAuth.disconnect(user.userId);
  }
}
