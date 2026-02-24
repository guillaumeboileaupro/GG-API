import { Body, Controller, Get, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserDto } from 'personal-cloud-shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { UsersService } from './users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  async getMe(@CurrentUser() user: { userId: string }): Promise<UserDto> {
    const me = await this.usersService.findById(user.userId);
    return this.usersService.toUserDto(me);
  }

  @Get('me/public-links')
  async getMyPublicLinks(
    @CurrentUser() user: { userId: string },
    @Query('verify') verify?: string
  ): Promise<
    | { links: Record<string, string | undefined> }
    | { links: Record<string, string | undefined>; reachability: Record<string, { url: string; reachable: boolean | null; status?: number }> }
  > {
    const me = await this.usersService.findById(user.userId);
    const withVerification = ['1', 'true', 'yes', 'on'].includes((verify || '').toLowerCase());
    if (!withVerification) {
      return { links: this.usersService.buildPublicProfileLinks(me) as Record<string, string | undefined> };
    }
    const resolved = await this.usersService.resolvePublicProfileLinks(me);
    return {
      links: resolved.links as Record<string, string | undefined>,
      reachability: resolved.reachability
    };
  }

  @Patch('me')
  async updateProfile(
    @CurrentUser() user: { userId: string },
    @Body() body: UpdateProfileDto
  ): Promise<UserDto> {
    return this.usersService.updateProfile(user.userId, body);
  }
}
