import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { rethrowGoogleAuthError } from './google-api-error.util';
import { GooglePeopleService } from './google-people.service';

@ApiTags('google-people')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('google/people')
export class GooglePeopleController {
  constructor(private readonly googlePeople: GooglePeopleService) {}

  @Get('contacts')
  async contacts(@CurrentUser() user: { userId: string }, @Query('max') max?: string) {
    try {
      const value = Number.parseInt(max || '50', 10);
      return await this.googlePeople.listContacts(user.userId, Number.isFinite(value) ? value : 50);
    } catch (error) {
      rethrowGoogleAuthError(error);
    }
  }
}
