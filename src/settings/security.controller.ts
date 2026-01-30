import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { ChangePasswordDto, RevokeAllSessionsDto, RevokeSessionDto } from './dto/security.dto';
import { SecurityService } from './security.service';

@ApiTags('security')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('security')
export class SecurityController {
  constructor(private readonly securityService: SecurityService) {}

  @Post('change-password')
  async changePassword(@CurrentUser() user: { userId: string }, @Body() body: ChangePasswordDto) {
    return this.securityService.changePassword(user.userId, body.currentPassword, body.newPassword);
  }

  @Get('sessions')
  async listSessions(@CurrentUser() user: { userId: string }, @Req() req: Request) {
    return this.securityService.listSessions(user.userId, req.headers['user-agent'], req.ip);
  }

  @Post('sessions/revoke')
  async revokeSession(@CurrentUser() user: { userId: string }, @Body() body: RevokeSessionDto) {
    return this.securityService.revokeSession(user.userId, body.sessionId);
  }

  @Post('sessions/revoke-all')
  async revokeAllSessions(
    @CurrentUser() user: { userId: string },
    @Body() body: RevokeAllSessionsDto,
    @Req() req: Request
  ) {
    const keepCurrent = body.keepCurrent !== false;
    return this.securityService.revokeAllSessions(user.userId, keepCurrent, req.headers['user-agent'], req.ip);
  }
}
