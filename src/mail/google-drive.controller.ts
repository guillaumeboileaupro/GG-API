import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { rethrowGoogleAuthError } from './google-api-error.util';
import { GoogleDriveService } from './google-drive.service';

@ApiTags('google-drive')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('google/drive')
export class GoogleDriveController {
  constructor(private readonly googleDrive: GoogleDriveService) {}

  @Get('files')
  async files(@CurrentUser() user: { userId: string }, @Query('folderId') folderId?: string) {
    try {
      return await this.googleDrive.listFiles(user.userId, folderId || 'root');
    } catch (error) {
      rethrowGoogleAuthError(error);
    }
  }
}
