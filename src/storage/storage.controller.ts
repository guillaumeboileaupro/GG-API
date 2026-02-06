import { Body, Controller, Get, Post, Query, Res, UseGuards, BadRequestException, ForbiddenException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { createReadStream, promises as fs } from 'fs';
import { StreamableFile } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { getStorageVolumeById, getStorageVolumes } from '../common/storage-volumes';
import { StorageService } from './storage.service';
import { AclRulesService } from '../admin/acl-rules.service';

type StorageVolumeDto = {
  id: string;
  label: string;
  isDefault: boolean;
  storageType: 'nas' | 'ftp' | 'local';
};

type StorageTreeQuery = {
  volumeId?: string;
  path?: string;
};

type StorageEnsureTargetDto = {
  volumeId?: string;
  path?: string;
  type?: 'file' | 'folder';
};

@ApiTags('storage')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('storage')
export class StorageController {
  constructor(
    private readonly storageService: StorageService,
    private readonly aclRules: AclRulesService
  ) {}

  @Get('volumes')
  async listVolumes(@CurrentUser() user: { userId: string; role: string }): Promise<{ items: StorageVolumeDto[] }> {
    const volumes = getStorageVolumes().map((volume) => ({
      id: volume.id,
      label: volume.label,
      isDefault: volume.isDefault,
      storageType: volume.storageType
    }));
    const items: StorageVolumeDto[] = [];
    for (const volume of volumes) {
      const allowed = await this.aclRules.canAccess(
        user,
        volume.storageType,
        volume.storageType === 'local' ? null : volume.id,
        'read'
      );
      if (allowed) {
        items.push(volume);
      }
    }
    return { items };
  }

  @Get('tree')
  async listTree(
    @CurrentUser() user: { userId: string; role: string },
    @Query() query: StorageTreeQuery
  ) {
    if (!query?.volumeId) {
      throw new BadRequestException('volumeId is required');
    }
    const volume = getStorageVolumeById(query.volumeId);
    if (!volume) {
      throw new BadRequestException('Invalid volume');
    }
    const allowed = await this.aclRules.canAccess(
      { userId: user.userId, role: user.role },
      volume.storageType,
      volume.storageType === 'local' ? null : volume.id,
      'read'
    );
    if (!allowed) {
      throw new ForbiddenException('Access denied');
    }
    const items = await this.storageService.listEntries(user.userId, query.volumeId, query.path);
    return { items };
  }

  @Get('file')
  async openFile(
    @CurrentUser() user: { userId: string; role: string },
    @Query('volumeId') volumeId: string,
    @Query('path') path: string,
    @Query('download') download: string | undefined,
    @Res({ passthrough: true }) res: Response
  ) {
    if (!volumeId || !path) {
      throw new BadRequestException('volumeId and path are required');
    }
    const volume = getStorageVolumeById(volumeId);
    if (!volume) {
      throw new BadRequestException('Invalid volume');
    }
    const allowed = await this.aclRules.canAccess(
      { userId: user.userId, role: user.role },
      volume.storageType,
      volume.storageType === 'local' ? null : volume.id,
      'read'
    );
    if (!allowed) {
      throw new ForbiddenException('Access denied');
    }
    const { fullPath, mimeType, filename } = await this.storageService.openFile(user.userId, volumeId, path);
    await fs.access(fullPath);
    const disposition = download ? 'attachment' : 'inline';
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `${disposition}; filename="${filename.replace(/"/g, '')}"`);
    return new StreamableFile(createReadStream(fullPath));
  }

  @Post('ensure-target')
  async ensureTarget(
    @CurrentUser() user: { userId: string; role: string },
    @Body() body: StorageEnsureTargetDto
  ) {
    if (!body?.volumeId || !body?.path || !body?.type) {
      throw new BadRequestException('volumeId, path, and type are required');
    }
    if (body.type !== 'file' && body.type !== 'folder') {
      throw new BadRequestException('type must be file or folder');
    }
    const volume = getStorageVolumeById(body.volumeId);
    if (!volume) {
      throw new BadRequestException('Invalid volume');
    }
    const allowed = await this.aclRules.canAccess(
      { userId: user.userId, role: user.role },
      volume.storageType,
      volume.storageType === 'local' ? null : volume.id,
      'read'
    );
    if (!allowed) {
      throw new ForbiddenException('Access denied');
    }
    return this.storageService.ensureTarget(user.userId, body.volumeId, body.path, body.type);
  }
}
