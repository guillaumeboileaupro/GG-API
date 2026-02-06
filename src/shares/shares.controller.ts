import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CreateShareDto } from './dto/create-share.dto';
import { PatchShareDto } from './dto/patch-share.dto';
import { SharesService } from './shares.service';

@ApiTags('shares')
@Controller('shares')
export class SharesController {
  constructor(private readonly sharesService: SharesService) {}

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async create(@CurrentUser() user: { userId: string }, @Body() body: CreateShareDto) {
    return this.sharesService.ensureShare(user.userId, body);
  }

  @Get()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async list(@CurrentUser() user: { userId: string }) {
    return this.sharesService.listShares(user.userId);
  }

  @Patch(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async patch(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: PatchShareDto
  ) {
    return this.sharesService.updateShare(user.userId, id, body);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async revoke(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.sharesService.revokeShare(user.userId, id);
  }

  @Post(':id/reactivate')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async reactivate(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.sharesService.reactivateShare(user.userId, id);
  }
}
