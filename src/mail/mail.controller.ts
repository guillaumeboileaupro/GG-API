import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Patch,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { Public } from '../common/public.decorator';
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
import { CreateImapAccountDto } from './dto/mail-account.dto';
import { ImapSmtpCreateDto, ImapSmtpTestDto } from './dto/mail-imap-smtp.dto';
import { MailAccountsService } from './mail-accounts.service';
import { MailUnifiedService } from './mail-unified.service';
import { ImapService } from './imap.service';

@ApiTags('mail')
@ApiBearerAuth()
@Controller('mail')
export class MailController {
  constructor(
    private readonly googleAuth: GoogleMailAuthService,
    private readonly gmail: GmailService,
    private readonly csrf: MailCsrfService,
    private readonly accounts: MailAccountsService,
    private readonly unified: MailUnifiedService,
    private readonly imap: ImapService
  ) {}

  @Get('google')
  @UseGuards(JwtAuthGuard)
  async googleAuthUrl(@CurrentUser() user: { userId: string }, @Res() res: Response) {
    const url = await this.googleAuth.createAuthUrl(user.userId);
    return res.redirect(url);
  }

  @Public()
  @Get('google/callback')
  @ApiOperation({ summary: 'Gmail OAuth callback', description: 'Browser redirect target for Google — not meant to be called directly. On success, links the Gmail account to the user found via the validated state; always redirects to the frontend account page.' })
  @ApiResponse({ status: 302, description: 'Redirect to the frontend account page with ?google=connected or ?google=error.' })
  async googleCallback(@Query('code') code: string, @Query('state') state: string, @Res() res: Response) {
    const accountPageBase = `${appConfig.frontendBaseUrl.replace(/\/+$/, '')}/compte`;
    try {
      const result = await this.googleAuth.handleCallback(code, state);
      await this.accounts.upsertGmailAccount(result.ownerId, { googleSub: result.googleSub, email: result.email });
      const params = new URLSearchParams({
        google: 'connected'
      });
      return res.redirect(302, `${accountPageBase}?${params.toString()}`);
    } catch {
      const params = new URLSearchParams({
        google: 'error'
      });
      return res.redirect(302, `${accountPageBase}?${params.toString()}`);
    }
  }

  @Get('accounts')
  @UseGuards(JwtAuthGuard)
  async listAccounts(@CurrentUser() user: { userId: string }) {
    return this.accounts.list(user.userId);
  }

  @Post('accounts/imap')
  @UseGuards(JwtAuthGuard)
  async createImapAccount(@CurrentUser() user: { userId: string }, @Body() body: CreateImapAccountDto) {
    return this.accounts.createImap(user.userId, body);
  }

  @Post('accounts/imap-smtp/test')
  @UseGuards(JwtAuthGuard)
  async testImapSmtp(@Body() body: ImapSmtpTestDto) {
    return this.imap.testImapSmtpConnection(body);
  }

  @Post('accounts/imap-smtp')
  @UseGuards(JwtAuthGuard)
  async createImapSmtpAccount(@CurrentUser() user: { userId: string }, @Body() body: ImapSmtpCreateDto) {
    return this.accounts.createImapSmtp(user.userId, body);
  }

  @Patch('accounts/:id/default')
  @UseGuards(JwtAuthGuard)
  async setDefaultAccount(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.accounts.setDefault(user.userId, id);
  }

  @Delete('accounts/:id')
  @UseGuards(JwtAuthGuard)
  async deleteAccount(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.accounts.remove(user.userId, id);
    return { ok: true };
  }

  @Get('unified/labels')
  @UseGuards(JwtAuthGuard)
  async unifiedLabels(@CurrentUser() user: { userId: string }, @Query('accountId') accountId?: string) {
    return this.unified.listLabels(user.userId, accountId);
  }

  @Post('unified/labels')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async unifiedCreateLabel(
    @CurrentUser() user: { userId: string },
    @Query('accountId') accountId: string | undefined,
    @Body() body: MailLabelDto
  ) {
    return this.unified.createLabel(user.userId, accountId, body);
  }

  @Get('unified/messages')
  @UseGuards(JwtAuthGuard)
  async unifiedMessages(
    @CurrentUser() user: { userId: string },
    @Query('accountId') accountId?: string,
    @Query('label') label?: string,
    @Query('pageToken') pageToken?: string,
    @Query('q') q?: string
  ) {
    return this.unified.listMessages(user.userId, accountId, { label, pageToken, q });
  }

  @Get('unified/thread/:threadId')
  @UseGuards(JwtAuthGuard)
  async unifiedThread(
    @CurrentUser() user: { userId: string },
    @Param('threadId') threadId: string,
    @Query('accountId') accountId?: string
  ) {
    return this.unified.getThread(user.userId, accountId, threadId);
  }

  @Get('unified/attachments/:messageId/:attachmentId')
  @UseGuards(JwtAuthGuard)
  async unifiedAttachment(
    @CurrentUser() user: { userId: string },
    @Param('messageId') messageId: string,
    @Param('attachmentId') attachmentId: string,
    @Query('accountId') accountId: string | undefined,
    @Res({ passthrough: true }) res: Response
  ) {
    const buffer = await this.unified.downloadAttachment(user.userId, accountId, messageId, attachmentId);
    res.setHeader('Content-Type', 'application/octet-stream');
    return buffer;
  }

  @Post('unified/send')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async unifiedSend(
    @CurrentUser() user: { userId: string },
    @Query('accountId') accountId: string | undefined,
    @Body() body: MailSendDto
  ) {
    return this.unified.send(user.userId, accountId, body);
  }

  @Post('unified/reply')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async unifiedReply(
    @CurrentUser() user: { userId: string },
    @Query('accountId') accountId: string | undefined,
    @Body() body: MailReplyDto
  ) {
    return this.unified.reply(user.userId, accountId, body);
  }

  @Post('unified/forward')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async unifiedForward(
    @CurrentUser() user: { userId: string },
    @Query('accountId') accountId: string | undefined,
    @Body() body: MailForwardDto
  ) {
    return this.unified.forward(user.userId, accountId, body);
  }

  @Post('unified/modify')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async unifiedModify(
    @CurrentUser() user: { userId: string },
    @Query('accountId') accountId: string | undefined,
    @Body() body: MailModifyDto
  ) {
    return this.unified.modify(user.userId, accountId, body);
  }

  @Get('unified/drafts')
  @UseGuards(JwtAuthGuard)
  async unifiedDrafts(@CurrentUser() user: { userId: string }, @Query('accountId') accountId?: string) {
    return this.unified.listDrafts(user.userId, accountId);
  }

  @Get('unified/drafts/:id')
  @UseGuards(JwtAuthGuard)
  async unifiedDraft(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Query('accountId') accountId?: string) {
    return this.unified.getDraft(user.userId, accountId, id);
  }

  @Post('unified/drafts')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async unifiedCreateDraft(
    @CurrentUser() user: { userId: string },
    @Query('accountId') accountId: string | undefined,
    @Body() body: MailDraftDto
  ) {
    return this.unified.createDraft(user.userId, accountId, body);
  }

  @Put('unified/drafts/:id')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async unifiedUpdateDraft(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Query('accountId') accountId: string | undefined,
    @Body() body: MailDraftDto
  ) {
    return this.unified.updateDraft(user.userId, accountId, id, body);
  }

  @Post('unified/drafts/:id/send')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async unifiedSendDraft(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Query('accountId') accountId: string | undefined
  ) {
    return this.unified.sendDraft(user.userId, accountId, id);
  }

  @Delete('unified/drafts/:id')
  @UseGuards(JwtAuthGuard, MailCsrfGuard)
  async unifiedDeleteDraft(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Query('accountId') accountId: string | undefined
  ) {
    return this.unified.deleteDraft(user.userId, accountId, id);
  }

  @Get('csrf')
  @UseGuards(JwtAuthGuard)
  async issueCsrf(@CurrentUser() user: { userId: string }) {
    return { token: await this.csrf.issueToken(user.userId) };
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
