import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { MailCsrfGuard } from './csrf.guard';
import { GoogleGmailSendDto } from './dto/google-gmail-send.dto';
import { GmailService } from './gmail.service';
import { rethrowGoogleAuthError } from './google-api-error.util';

@ApiTags('google-gmail')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('google/gmail')
export class GoogleGmailController {
  constructor(private readonly gmail: GmailService) {}

  @Get('messages')
  async messages(
    @CurrentUser() user: { userId: string },
    @Query('label') label?: string,
    @Query('pageToken') pageToken?: string,
    @Query('q') q?: string,
    @Query('max') max?: string
  ) {
    try {
      const parsedMax = Number.parseInt(max || '20', 10);
      return await this.gmail.listMessages(user.userId, {
        label,
        pageToken,
        q,
        max: Number.isFinite(parsedMax) ? parsedMax : 20
      });
    } catch (error) {
      rethrowGoogleAuthError(error);
    }
  }

  @Get('message/:id')
  async message(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    try {
      return await this.gmail.getMessage(user.userId, id);
    } catch (error) {
      rethrowGoogleAuthError(error);
    }
  }

  @Post('send')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async send(@CurrentUser() user: { userId: string }, @Body() body: GoogleGmailSendDto) {
    try {
      const recipients = body.to
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      const response = await this.gmail.send(user.userId, {
        to: recipients,
        subject: body.subject,
        bodyText: body.text,
        bodyHtml: body.html
      });
      return { id: response.id || '' };
    } catch (error) {
      rethrowGoogleAuthError(error);
    }
  }
}
