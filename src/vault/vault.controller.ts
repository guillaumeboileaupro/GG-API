import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { VaultSyncPrepareRequestDto, VaultSyncRunRequestDto } from './dto/vault-sync.dto';
import { CreateVaultEntryDto, UpdateVaultEntryDto } from './dto/vault-entry.dto';
import { VaultwardenBridgeService } from './vaultwarden-bridge.service';
import { VaultService } from './vault.service';

@ApiTags('vault')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('vault')
export class VaultController {
  constructor(
    private readonly vaultService: VaultService,
    private readonly vaultwardenBridge: VaultwardenBridgeService
  ) {}

  @Get('entries')
  listEntries(@CurrentUser() user: { userId: string }) {
    return this.vaultService.listEntries(user.userId);
  }

  @Get('entries/checks')
  listEntryPasswordChecks(@CurrentUser() user: { userId: string }) {
    return this.vaultService.getPasswordChecks(user.userId);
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

  @Get('sync/status')
  getVaultwardenSyncStatus(@CurrentUser() user: { userId: string }) {
    return this.vaultwardenBridge.getStatusForUser(user.userId);
  }

  @Post('sync/provision')
  provisionVaultwardenUser(@CurrentUser() user: { userId: string }) {
    return this.vaultwardenBridge.ensureProvisionedForUser(user.userId, 'manual');
  }

  @Post('sync/prepare')
  prepareVaultwardenSync(
    @CurrentUser() user: { userId: string },
    @Body() body: VaultSyncPrepareRequestDto
  ) {
    const mode = body?.mode === 'all' ? 'all' : 'pending';
    return this.vaultwardenBridge.prepareVaultwardenSyncCsv(user.userId, mode);
  }

  @Post('sync/run')
  runVaultwardenSync(
    @CurrentUser() user: { userId: string },
    @Body() body: VaultSyncRunRequestDto
  ) {
    return this.vaultwardenBridge.syncNowForUser(user.userId, body || {});
  }

  @Get('sync/export.csv')
  async exportVaultwardenSyncCsv(
    @CurrentUser() user: { userId: string },
    @Query('mode') modeParam: string | undefined,
    @Res({ passthrough: true }) res: Response
  ) {
    const mode = modeParam === 'all' ? 'all' : 'pending';
    const prepared = await this.vaultwardenBridge.prepareVaultwardenSyncCsv(user.userId, mode);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(prepared.filename)}"`);
    return new StreamableFile(Buffer.from(prepared.csv, 'utf8'));
  }
}

const sanitizeFilename = (value: string): string => {
  const raw = (value || '').trim();
  if (!raw) {
    return 'vaultwarden-sync.csv';
  }
  return raw.replace(/[^\w.\-]+/g, '_');
};
