import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { randomUUID } from 'crypto';
import { existsSync, mkdirSync } from 'fs';
import { appConfig } from '../common/config';
import { GoogleMailAuthService } from './google.service';
import { GmailService } from './gmail.service';
import { MailCsrfService } from './csrf.service';
import { MailCsrfGuard } from './csrf.guard';
import { MailSendDto } from './dto/mail-send.dto';
import { MailReplyDto } from './dto/mail-reply.dto';
import { MailForwardDto } from './dto/mail-forward.dto';
import { MailModifyDto } from './dto/mail-modify.dto';
import { MailDraftDto } from './dto/mail-draft.dto';
import { MailLabelDto } from './dto/mail-label.dto';

@ApiTags('mail')
@ApiBearerAuth()
@Controller('mail')
export class MailController {
  constructor(
    private readonly googleAuth: GoogleMailAuthService,
    private readonly gmail: GmailService,
    private readonly csrf: MailCsrfService
  ) {}

  @Get('google')
  @UseGuards(JwtAuthGuard)
  async googleAuthUrl(@CurrentUser() user: { userId: string }, @Res() res: Response) {
    const url = this.googleAuth.createAuthUrl(user.userId);
    return res.redirect(url);
  }

  @Get('google/callback')
  async googleCallback(@Query('code') code: string, @Query('state') state: string, @Res() res: Response) {
    try {
      await this.googleAuth.handleCallback(code, state);
      return res.redirect(`${appConfig.appPublicUrl}/auth/google/callback?status=ok`);
    } catch {
      return res.redirect(`${appConfig.appPublicUrl}/auth/google/callback?status=error`);
    }
  }

  @Get('csrf')
  @UseGuards(JwtAuthGuard)
  async issueCsrf(@CurrentUser() user: { userId: string }) {
    return { token: this.csrf.issueToken(user.userId) };
  }

  @Get('gmail/labels')
  @UseGuards(JwtAuthGuard)
  async labels(@CurrentUser() user: { userId: string }) {
    return this.gmail.listLabels(user.userId);
  }

  @Post('gmail/labels')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async createLabel(@CurrentUser() user: { userId: string }, @Body() body: MailLabelDto) {
    return this.gmail.createLabel(user.userId, body);
  }

  @Get('gmail/messages')
  @UseGuards(JwtAuthGuard)
  async messages(
    @CurrentUser() user: { userId: string },
    @Query('label') label?: string,
    @Query('pageToken') pageToken?: string,
    @Query('q') q?: string
  ) {
    return this.gmail.listMessages(user.userId, { label, pageToken, q });
  }

  @Get('gmail/thread/:threadId')
  @UseGuards(JwtAuthGuard)
  async thread(@CurrentUser() user: { userId: string }, @Param('threadId') threadId: string) {
    return this.gmail.getThread(user.userId, threadId);
  }

  @Get('gmail/attachments/:messageId/:attachmentId')
  @UseGuards(JwtAuthGuard)
  async attachment(
    @CurrentUser() user: { userId: string },
    @Param('messageId') messageId: string,
    @Param('attachmentId') attachmentId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const buffer = await this.gmail.downloadAttachment(user.userId, messageId, attachmentId);
    res.setHeader('Content-Type', 'application/octet-stream');
    return buffer;
  }

  @Post('gmail/send')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async send(@CurrentUser() user: { userId: string }, @Body() body: MailSendDto) {
    return this.gmail.send(user.userId, body);
  }

  @Post('gmail/reply')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async reply(@CurrentUser() user: { userId: string }, @Body() body: MailReplyDto) {
    return this.gmail.reply(user.userId, body);
  }

  @Post('gmail/forward')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async forward(@CurrentUser() user: { userId: string }, @Body() body: MailForwardDto) {
    return this.gmail.forward(user.userId, body);
  }

  @Post('gmail/modify')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async modify(@CurrentUser() user: { userId: string }, @Body() body: MailModifyDto) {
    return this.gmail.modify(user.userId, body);
  }

  @Get('gmail/drafts')
  @UseGuards(JwtAuthGuard)
  async listDrafts(@CurrentUser() user: { userId: string }) {
    return this.gmail.listDrafts(user.userId);
  }

  @Get('gmail/drafts/:id')
  @UseGuards(JwtAuthGuard)
  async getDraft(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.gmail.getDraft(user.userId, id);
  }

  @Post('gmail/drafts')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async createDraft(@CurrentUser() user: { userId: string }, @Body() body: MailDraftDto) {
    return this.gmail.createDraft(user.userId, body);
  }

  @Post('gmail/drafts/:id/send')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async sendDraft(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.gmail.sendDraft(user.userId, id);
  }

  @Put('gmail/drafts/:id')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async updateDraft(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: MailDraftDto
  ) {
    return this.gmail.updateDraft(user.userId, id, body);
  }

  @Delete('gmail/drafts/:id')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async deleteDraft(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.gmail.deleteDraft(user.userId, id);
  }

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (req, file, cb) => {
          const basePath = join(appConfig.storageBasePath, 'mail-uploads');
          if (!existsSync(basePath)) {
            mkdirSync(basePath, { recursive: true });
          }
          cb(null, basePath);
        },
        filename: (req, file, cb) => {
          const filename = `${randomUUID()}${extname(file.originalname)}`;
          cb(null, filename);
        }
      }),
      limits: { fileSize: 20 * 1024 * 1024 }
    })
  )
  async upload(@CurrentUser() user: { userId: string }, @UploadedFile() file: Express.Multer.File) {
    return this.gmail.saveUpload(user.userId, file);
  }
}
