import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CreateVaultEntryDto, UpdateVaultEntryDto } from './dto/vault-entry.dto';
import { VaultService } from './vault.service';

@ApiTags('vault')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('vault')
export class VaultController {
  constructor(private readonly vaultService: VaultService) {}

  @Get('entries')
  listEntries(@CurrentUser() user: { userId: string }) {
    return this.vaultService.listEntries(user.userId);
  }

  @Post('entries')
  createEntry(
    @CurrentUser() user: { userId: string },
    @Body() payload: CreateVaultEntryDto
  ) {
    return this.vaultService.createEntry(user.userId, payload);
  }

  @Patch('entries/:id([0-9a-fA-F]{24})')
  updateEntry(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() payload: UpdateVaultEntryDto
  ) {
    return this.vaultService.updateEntry(user.userId, id, payload);
  }

  @Delete('entries/:id([0-9a-fA-F]{24})')
  async deleteEntry(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.vaultService.deleteEntry(user.userId, id);
    return { ok: true };
  }

  @Get('entries/:id([0-9a-fA-F]{24})/secret')
  getEntrySecret(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.vaultService.getEntrySecret(user.userId, id);
  }
}
