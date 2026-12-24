import { Controller, Get, Logger, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { appConfig } from '../common/config';
import { CurrentUser } from '../common/current-user.decorator';
import { Public } from '../common/public.decorator';
import { CvService } from './cv.service';

@ApiTags('cv')
@Controller('cv/linkedin')
export class CvLinkedinController {
  private readonly logger = new Logger(CvLinkedinController.name);

  constructor(private readonly cvService: CvService) {}

  @Get('start')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async start(@CurrentUser() user: { userId: string }) {
    const url = await this.cvService.createLinkedinAuthUrl(user.userId);
    return { url };
  }

  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'LinkedIn OAuth callback', description: 'Browser redirect target for LinkedIn — not meant to be called directly. State is validated against the value issued by `start`; always redirects back to the frontend with a status query param, success or failure.' })
  @ApiResponse({ status: 302, description: 'Redirect to the frontend callback page with ?status=ok or ?status=error.' })
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Res() res: Response,
    @Query('error') oauthError?: string,
    @Query('error_description') oauthErrorDescription?: string
  ) {
    const frontendCallbackBase = `${appConfig.frontendBaseUrl.replace(/\/+$/, '')}/auth/google/callback`;
    if (oauthError) {
      this.logger.warn(`LinkedIn OAuth callback error=${oauthError}`);
      const params = new URLSearchParams({
        provider: 'linkedin',
        status: 'error',
        source: 'cv',
        reason: oauthError
      });
      if (oauthErrorDescription) {
        params.set('description', oauthErrorDescription);
      }
      return res.redirect(302, `${frontendCallbackBase}?${params.toString()}`);
    }

    if (!code || !state) {
      const params = new URLSearchParams({
        provider: 'linkedin',
        status: 'error',
        source: 'cv',
        reason: 'oauth_callback_missing_params'
      });
      return res.redirect(302, `${frontendCallbackBase}?${params.toString()}`);
    }

    try {
      await this.cvService.handleLinkedinCallback(code, state);
      const params = new URLSearchParams({
        provider: 'linkedin',
        status: 'ok',
        source: 'cv'
      });
      return res.redirect(302, `${frontendCallbackBase}?${params.toString()}`);
    } catch (error) {
      this.logger.warn(`LinkedIn OAuth callback failed: ${(error as Error)?.message || 'unknown'}`);
      const params = new URLSearchParams({
        provider: 'linkedin',
        status: 'error',
        source: 'cv',
        reason: 'oauth_callback_failed'
      });
      return res.redirect(302, `${frontendCallbackBase}?${params.toString()}`);
    }
  }
}
