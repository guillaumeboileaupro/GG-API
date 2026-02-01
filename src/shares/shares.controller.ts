import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CreateShareDto } from './dto/create-share.dto';
import { PatchShareDto } from './dto/patch-share.dto';
import { ListSharesDto } from './dto/list-shares.dto';
import { SharesService } from './shares.service';

@ApiTags('shares')
@Controller('shares')
export class SharesController {
  constructor(private readonly sharesService: SharesService) {}

  @Get()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async list(@CurrentUser() user: { userId: string }, @Query() query: ListSharesDto) {
    return this.sharesService.listShares(user.userId, query);
  }

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async create(@CurrentUser() user: { userId: string }, @Body() body: CreateShareDto) {
    return this.sharesService.createShare(user.userId, body);
  }

  @Patch(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async patch(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: PatchShareDto
  ) {
    return this.sharesService.patchShare(user.userId, id, body);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async revoke(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.sharesService.revokeShare(user.userId, id);
  }
}
