import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Response } from 'express';
import { gzipSync } from 'zlib';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AdminOnlyGuard } from '../common/admin.guard';
import { AdminUsersService } from './admin-users.service';
import { AdminGroupsService } from './admin-groups.service';
import { AclRulesService } from './acl-rules.service';
import { AdminMakeLogsService, AdminMakeLogStatus } from './admin-make-logs.service';
import { AdminErrorLogsService } from './admin-error-logs.service';
import { AdminStorageRedundancyService } from './admin-storage-redundancy.service';
import { AdminUserCreateDto, AdminUserUpdateDto } from './dto/admin-user.dto';
import { AdminGroupCreateDto, AdminGroupUpdateDto, AdminGroupMembersDto } from './dto/admin-group.dto';
import { AdminAclCreateDto, AdminAclUpdateDto } from './dto/admin-acl.dto';
import { AdminStorageRedundancyRepairDto } from './dto/admin-storage-redundancy.dto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Group, GroupDocument } from '../groups/schemas/group.schema';
import { AclRule, AclRuleDocument } from './schemas/acl-rule.schema';
import { CentralErrorLogSource } from '../common/error-log.service';
import { SecurityEventService } from '../common/security-event.service';
import { SecurityEventSeverity } from '../common/schemas/security-event.schema';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminOnlyGuard)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly groups: AdminGroupsService,
    private readonly acl: AclRulesService,
    private readonly makeLogs: AdminMakeLogsService,
    private readonly errorLogs: AdminErrorLogsService,
    private readonly storageRedundancy: AdminStorageRedundancyService,
    private readonly securityEvents: SecurityEventService,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Group.name) private readonly groupModel: Model<GroupDocument>,
    @InjectModel(AclRule.name) private readonly aclModel: Model<AclRuleDocument>
  ) {}

  @Get('stats')
  async stats() {
    const [usersCount, groupsCount, rulesCount] = await Promise.all([
      this.userModel.countDocuments().exec(),
      this.groupModel.countDocuments().exec(),
      this.aclModel.countDocuments().exec()
    ]);
    return { usersCount, groupsCount, rulesCount };
  }

  // Users
  @Get('users')
  async listUsers() {
    return this.users.list();
  }

  @Post('users')
  async createUser(@Body() body: AdminUserCreateDto) {
    return this.users.create(body);
  }

  @Patch('users/:id')
  async updateUser(@Param('id') id: string, @Body() body: AdminUserUpdateDto) {
    return this.users.update(id, body);
  }

  @Post('users/:id/reset-password')
  async resetPassword(@Param('id') id: string) {
    return this.users.resetPassword(id);
  }

  @Post('users/:id/toggle-active')
  async toggleActive(@Param('id') id: string) {
    return this.users.toggleActive(id);
  }

  @Delete('users/:id')
  async deleteUser(@Param('id') id: string) {
    await this.users.remove(id);
    return { ok: true };
  }

  // Groups
  @Get('groups')
  async listGroups() {
    return this.groups.list();
  }

  @Post('groups')
  async createGroup(@CurrentUser() user: { userId: string }, @Body() body: AdminGroupCreateDto) {
    return this.groups.create(user.userId, body);
  }

  @Patch('groups/:id')
  async updateGroup(@Param('id') id: string, @Body() body: AdminGroupUpdateDto) {
    return this.groups.update(id, body);
  }

  @Post('groups/:id/members')
  async updateGroupMembers(@Param('id') id: string, @Body() body: AdminGroupMembersDto) {
    return this.groups.updateMembers(id, body);
  }

  @Delete('groups/:id')
  async deleteGroup(@Param('id') id: string) {
    await this.groups.remove(id);
    return { ok: true };
  }

  // ACL
  @Get('acl')
  async listAcl() {
    const rules = await this.acl.list();
    return rules.map((rule) => this.toAclDto(rule));
  }

  @Post('acl')
  async createAcl(@Body() body: AdminAclCreateDto) {
    const created = await this.acl.create(body);
    return this.toAclDto(created);
  }

  @Patch('acl/:id')
  async updateAcl(@Param('id') id: string, @Body() body: AdminAclUpdateDto) {
    const updated = await this.acl.update(id, body);
    return this.toAclDto(updated);
  }

  @Delete('acl/:id')
  async deleteAcl(@Param('id') id: string) {
    await this.acl.remove(id);
    return { ok: true };
  }

  @Get('make-logs')
  async listMakeLogs(
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('target') target?: string,
    @Query('q') q?: string
  ) {
    const parsedLimit = Number.parseInt(limit || '', 10);
    const parsedStatus: AdminMakeLogStatus | undefined = this.parseMakeLogStatus(status);

    return this.makeLogs.list({
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      status: parsedStatus,
      target: (target || '').trim() || undefined,
      q: (q || '').trim() || undefined
    });
  }

  @Get('make-logs/export')
  async exportMakeLogs(
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('status') status: string | undefined,
    @Query('target') target: string | undefined,
    @Query('q') q: string | undefined,
    @Res({ passthrough: true }) res: Response
  ) {
    const parsedStatus = this.parseMakeLogStatus(status);
    const fromTs = this.parseDateFilter(from, 'from', false);
    const toTs = this.parseDateFilter(to, 'to', true);
    if (Number.isFinite(fromTs) && Number.isFinite(toTs) && Number(fromTs) > Number(toTs)) {
      throw new BadRequestException(`'from' must be lower or equal to 'to'`);
    }

    const exportedAt = new Date().toISOString();
    const data = this.makeLogs.listAll({
      status: parsedStatus,
      target: (target || '').trim() || undefined,
      q: (q || '').trim() || undefined,
      fromTs: Number.isFinite(fromTs) ? Number(fromTs) : undefined,
      toTs: Number.isFinite(toTs) ? Number(toTs) : undefined
    });

    const payload = {
      exportedAt,
      from: Number.isFinite(fromTs) ? new Date(Number(fromTs)).toISOString() : null,
      to: Number.isFinite(toTs) ? new Date(Number(toTs)).toISOString() : null,
      logFile: data.logFile,
      total: data.total,
      items: data.items
    };

    const content = JSON.stringify(payload, null, 2);
    const compressed = gzipSync(Buffer.from(content, 'utf8'));
    const filename = this.buildMakeLogsExportFilename(fromTs, toTs, {
      status: parsedStatus,
      target: (target || '').trim() || undefined,
      q: (q || '').trim() || undefined
    });
    const safeFilename = sanitizeContentDispositionFilename(filename);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    );
    return new StreamableFile(compressed);
  }

  @Get('error-logs')
  async listErrorLogs(
    @Query('limit') limit?: string,
    @Query('source') source?: string,
    @Query('statusCode') statusCode?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string
  ) {
    const parsedLimit = Number.parseInt(limit || '', 10);
    const parsedStatusCode = Number.parseInt(statusCode || '', 10);
    const parsedSource = this.parseErrorSource(source);
    const fromTs = this.parseDateFilter(from, 'from', false);
    const toTs = this.parseDateFilter(to, 'to', true);

    if (Number.isFinite(fromTs) && Number.isFinite(toTs) && Number(fromTs) > Number(toTs)) {
      throw new BadRequestException(`'from' must be lower or equal to 'to'`);
    }

    return this.errorLogs.list({
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      source: parsedSource,
      statusCode: Number.isFinite(parsedStatusCode) ? parsedStatusCode : undefined,
      q: (q || '').trim() || undefined,
      fromTs: Number.isFinite(fromTs) ? Number(fromTs) : undefined,
      toTs: Number.isFinite(toTs) ? Number(toTs) : undefined
    });
  }

  @Get('error-logs/export')
  async exportErrorLogs(
    @Query('source') source: string | undefined,
    @Query('statusCode') statusCode: string | undefined,
    @Query('q') q: string | undefined,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Res({ passthrough: true }) res: Response
  ) {
    const parsedStatusCode = Number.parseInt(statusCode || '', 10);
    const parsedSource = this.parseErrorSource(source);
    const fromTs = this.parseDateFilter(from, 'from', false);
    const toTs = this.parseDateFilter(to, 'to', true);
    if (Number.isFinite(fromTs) && Number.isFinite(toTs) && Number(fromTs) > Number(toTs)) {
      throw new BadRequestException(`'from' must be lower or equal to 'to'`);
    }

    const exportedAt = new Date().toISOString();
    const data = this.errorLogs.listAll({
      source: parsedSource,
      statusCode: Number.isFinite(parsedStatusCode) ? parsedStatusCode : undefined,
      q: (q || '').trim() || undefined,
      fromTs: Number.isFinite(fromTs) ? Number(fromTs) : undefined,
      toTs: Number.isFinite(toTs) ? Number(toTs) : undefined
    });

    const payload = {
      exportedAt,
      from: Number.isFinite(fromTs) ? new Date(Number(fromTs)).toISOString() : null,
      to: Number.isFinite(toTs) ? new Date(Number(toTs)).toISOString() : null,
      logFile: data.logFile,
      total: data.total,
      items: data.items
    };

    const content = JSON.stringify(payload, null, 2);
    const compressed = gzipSync(Buffer.from(content, 'utf8'));
    const filename = this.buildErrorLogsExportFilename(fromTs, toTs, {
      source: parsedSource,
      statusCode: Number.isFinite(parsedStatusCode) ? parsedStatusCode : undefined,
      q: (q || '').trim() || undefined
    });
    const safeFilename = sanitizeContentDispositionFilename(filename);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    );
    return new StreamableFile(compressed);
  }

  @Get('storage-redundancy/status')
  async getStorageRedundancyStatus() {
    return this.storageRedundancy.getStatus();
  }

  @Get('storage-redundancy/runs')
  async listStorageRedundancyRuns(@Query('limit') limit?: string) {
    const parsedLimit = Number.parseInt(limit || '', 10);
    return this.storageRedundancy.listRuns(Number.isFinite(parsedLimit) ? parsedLimit : undefined);
  }

  @Post('storage-redundancy/sync')
  async runStorageRedundancySync() {
    return this.storageRedundancy.sync();
  }

  @Post('storage-redundancy/verify')
  async runStorageRedundancyVerify() {
    return this.storageRedundancy.verify();
  }

  @Post('storage-redundancy/repair')
  async runStorageRedundancyRepair(@Body() body: AdminStorageRedundancyRepairDto) {
    return this.storageRedundancy.repair(body.target, body.source);
  }

  @Get('security-events')
  async listSecurityEvents(
    @Query('limit') limit?: string,
    @Query('severity') severity?: string,
    @Query('type') type?: string,
    @Query('ip') ip?: string
  ) {
    const parsedLimit = Number.parseInt(limit || '', 10);
    const parsedSeverity = this.parseSecurityEventSeverity(severity);
    const items = await this.securityEvents.list({
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      severity: parsedSeverity,
      type: (type || '').trim() || undefined,
      ip: (ip || '').trim() || undefined
    });
    return items.map((item) => ({
      id: item._id?.toString?.() || '',
      type: item.type || '',
      severity: item.severity || 'warn',
      timestamp: item.timestamp instanceof Date ? item.timestamp.toISOString() : '',
      message: item.message || '',
      ip: item.ip || '',
      requestId: item.requestId || '',
      userId: item.userId || '',
      emailMasked: item.emailMasked || '',
      path: item.path || '',
      method: item.method || '',
      userAgent: item.userAgent || '',
      metadata: item.metadata || {}
    }));
  }

  private toAclDto(rule: AclRuleDocument) {
    return {
      id: rule._id.toString(),
      targetType: rule.targetType,
      targetId: rule.targetId ?? null,
      subjectType: rule.subjectType,
      subjectId: rule.subjectId,
      permission: rule.permission,
      createdAt: rule.createdAt?.toISOString()
    };
  }

  private parseMakeLogStatus(status?: string): AdminMakeLogStatus | undefined {
    return status === 'success' || status === 'failure' ? status : undefined;
  }

  private parseErrorSource(source?: string): CentralErrorLogSource | undefined {
    return source === 'http' || source === 'process' ? source : undefined;
  }

  private parseSecurityEventSeverity(value?: string): SecurityEventSeverity | undefined {
    if (value === 'info' || value === 'warn' || value === 'alert') {
      return value;
    }
    return undefined;
  }

  private parseDateFilter(rawValue: string | undefined, name: 'from' | 'to', endOfDay: boolean): number | undefined {
    const value = (rawValue || '').trim();
    if (!value) {
      return undefined;
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const iso = endOfDay ? `${value}T23:59:59.999Z` : `${value}T00:00:00.000Z`;
      const ts = Date.parse(iso);
      if (Number.isFinite(ts)) {
        return ts;
      }
      throw new BadRequestException(`Invalid '${name}' date value`);
    }

    const ts = Date.parse(value);
    if (Number.isFinite(ts)) {
      return ts;
    }
    throw new BadRequestException(`Invalid '${name}' date value`);
  }

  private buildMakeLogsExportFilename(
    fromTs?: number,
    toTs?: number,
    filters?: {
      status?: AdminMakeLogStatus;
      target?: string;
      q?: string;
    }
  ): string {
    const parts: string[] = ['make-logs'];
    if (!Number.isFinite(fromTs) && !Number.isFinite(toTs)) {
      parts.push('all');
    } else {
      const fromPart = Number.isFinite(fromTs) ? this.toFilenameDateToken(Number(fromTs)) : 'min';
      const toPart = Number.isFinite(toTs) ? this.toFilenameDateToken(Number(toTs)) : 'max';
      parts.push(`${fromPart}-to-${toPart}`);
    }

    if (filters?.status) {
      parts.push(`status-${filters.status}`);
    }
    const targetToken = this.toFilenameFilterToken(filters?.target, 24);
    if (targetToken) {
      parts.push(`target-${targetToken}`);
    }
    const queryToken = this.toFilenameFilterToken(filters?.q, 24);
    if (queryToken) {
      parts.push(`q-${queryToken}`);
    }
    return `${parts.join('-')}.json.gz`;
  }

  private buildErrorLogsExportFilename(
    fromTs?: number,
    toTs?: number,
    filters?: {
      source?: CentralErrorLogSource;
      statusCode?: number;
      q?: string;
    }
  ): string {
    const parts: string[] = ['error-logs'];
    if (!Number.isFinite(fromTs) && !Number.isFinite(toTs)) {
      parts.push('all');
    } else {
      const fromPart = Number.isFinite(fromTs) ? this.toFilenameDateToken(Number(fromTs)) : 'min';
      const toPart = Number.isFinite(toTs) ? this.toFilenameDateToken(Number(toTs)) : 'max';
      parts.push(`${fromPart}-to-${toPart}`);
    }

    if (filters?.source) {
      parts.push(`source-${filters.source}`);
    }
    if (Number.isFinite(filters?.statusCode)) {
      parts.push(`status-${filters?.statusCode}`);
    }
    const queryToken = this.toFilenameFilterToken(filters?.q, 24);
    if (queryToken) {
      parts.push(`q-${queryToken}`);
    }
    return `${parts.join('-')}.json.gz`;
  }

  private toFilenameFilterToken(value: string | undefined, maxLength: number): string {
    const trimmed = (value || '').trim();
    if (!trimmed) {
      return '';
    }
    const normalized = trimmed
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!normalized) {
      return '';
    }
    return normalized.slice(0, maxLength).replace(/-+$/g, '');
  }

  private toFilenameDateToken(ts: number): string {
    return new Date(ts).toISOString().replace(/[:-]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }
}

const sanitizeContentDispositionFilename = (name: string): string =>
  (name || 'download')
    .replace(/[\r\n"]/g, '_')
    .replace(/[\u0000-\u001f]/g, '_')
    .trim() || 'download';
