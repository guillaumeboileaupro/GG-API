import { Controller, Get, Logger, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { appConfig } from '../common/config';
import { CurrentUser } from '../common/current-user.decorator';
import { Public } from '../common/public.decorator';
import { GoogleContactsService } from './google-contacts.service';

@ApiTags('contacts')
@ApiBearerAuth()
@Controller('contacts/google')
export class ContactsGoogleController {
  private readonly logger = new Logger(ContactsGoogleController.name);

  constructor(private readonly google: GoogleContactsService) {}

  @Get('start')
  @UseGuards(JwtAuthGuard)
  async start(@CurrentUser() user: { userId: string }) {
    const url = await this.google.createAuthUrl(user.userId);
    return { url };
  }

  @Public()
  @Get('callback')
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Res() res: Response,
    @Query('error') oauthError?: string,
    @Query('error_description') oauthErrorDescription?: string
  ) {
    const frontendCallbackBase = `${appConfig.frontendBaseUrl.replace(/\/+$/, '')}/auth/google/callback`;
    if (oauthError) {
      this.logger.warn(`Contacts OAuth callback error=${oauthError}`);
      const params = new URLSearchParams({
        google: 'error',
        status: 'error',
        source: 'contacts',
        reason: oauthError
      });
      if (oauthErrorDescription) {
        params.set('description', oauthErrorDescription);
      }
      return res.redirect(302, `${frontendCallbackBase}?${params.toString()}`);
    }

    try {
      await this.google.handleCallback(code, state);
      const params = new URLSearchParams({
        google: 'connected',
        status: 'ok',
        source: 'contacts'
      });
      return res.redirect(302, `${frontendCallbackBase}?${params.toString()}`);
    } catch {
      this.logger.warn('Contacts OAuth callback failed');
      const params = new URLSearchParams({
        google: 'error',
        status: 'error',
        source: 'contacts',
        reason: 'oauth_callback_failed'
      });
      return res.redirect(302, `${frontendCallbackBase}?${params.toString()}`);
    }
  }

  @Get('status')
  @UseGuards(JwtAuthGuard)
  async status(@CurrentUser() user: { userId: string }) {
    return this.google.getStatus(user.userId);
  }

  @Post('sync')
  @UseGuards(JwtAuthGuard)
  async sync(@CurrentUser() user: { userId: string }) {
    return this.google.sync(user.userId);
  }

  @Post('disconnect')
  @UseGuards(JwtAuthGuard)
  async disconnect(@CurrentUser() user: { userId: string }) {
    return this.google.disconnect(user.userId);
  }
}
