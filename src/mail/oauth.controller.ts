import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { GoogleMailAuthService } from './google.service';

@ApiTags('auth')
@ApiBearerAuth()
@Controller('auth/google')
export class AuthGoogleController {
  constructor(private readonly googleAuth: GoogleMailAuthService) {}

  @Get('start')
  @UseGuards(JwtAuthGuard)
  async start(@CurrentUser() user: { userId: string }) {
    const url = this.googleAuth.createAuthUrl(user.userId);
    return { url };
  }
}
