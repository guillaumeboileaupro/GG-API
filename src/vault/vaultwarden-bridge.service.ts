import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  VaultEntryDto,
  VaultwardenSyncPrepareDto,
  VaultwardenSyncPullDto,
  VaultwardenSyncRunRequestDto,
  VaultwardenSyncRunDto,
  VaultwardenSyncStatusDto
} from 'personal-cloud-shared';
import { appConfig } from '../common/config';
import { SecurityEventService } from '../common/security-event.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import { VaultEntry, VaultEntryDocument } from './schemas/vault-entry.schema';
import { VaultService } from './vault.service';

type ProvisionTrigger = 'manual' | 'register' | 'admin' | 'login';
type PrepareMode = 'all' | 'pending';
type SyncPullSource = 'vaultwarden_csv';

type InviteResult = {
  ok: boolean;
  alreadyExists: boolean;
  statusCode: number;
  message: string;
};

type PrepareOptions = {
  excludeEntryIds?: string[];
};

type ParsedPullRow = {
  type: string;
  title: string;
  username: string;
  password: string;
  uri: string;
  notes: string;
};

type ParsedPullCsv = {
  source: SyncPullSource;
  rows: ParsedPullRow[];
  rowsTotal: number;
  skippedMissingPassword: number;
  skippedUnsupportedType: number;
  skippedInvalid: number;
};

type PullSyncInternalResult = {
  stats: VaultwardenSyncPullDto;
  touchedEntryIds: string[];
};

@Injectable()
export class VaultwardenBridgeService {
  private readonly logger = new Logger(VaultwardenBridgeService.name);
  private readonly enabled = appConfig.vaultwardenSyncEnabled;
  private readonly autoProvisionEnabled = this.enabled && appConfig.vaultwardenSyncAutoProvision;
  private readonly timeoutMs = Number.isFinite(appConfig.vaultwardenSyncTimeoutMs)
    ? Math.max(1000, Math.floor(appConfig.vaultwardenSyncTimeoutMs))
    : 8000;
  private readonly baseUrl = this.normalizeBaseUrl(appConfig.vaultwardenBaseUrl || 'http://vaultwarden');

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(VaultEntry.name) private readonly vaultEntryModel: Model<VaultEntryDocument>,
    private readonly vaultService: VaultService,
    private readonly securityEvents: SecurityEventService
  ) {}

  async autoProvisionUser(userId: string, trigger: Exclude<ProvisionTrigger, 'manual'>): Promise<void> {
    if (!this.autoProvisionEnabled) {
      return;
    }
    try {
      await this.ensureProvisionedForUser(userId, trigger);
    } catch (error) {
      const message = this.sanitizeOperationalMessage(error instanceof Error ? error.message : String(error), 220);
      this.logger.warn(`Vaultwarden auto-provision skipped for user=${userId}: ${message}`);
    }
  }

  async getStatusForUser(userId: string): Promise<VaultwardenSyncStatusDto> {
    const user = await this.findUserById(userId);
    const pending = await this.pendingEntriesCount(user._id, user.vaultwardenSync?.lastSyncPreparedAt);
    return this.toStatusDto(user, pending);
  }

  async ensureProvisionedForUser(userId: string, trigger: ProvisionTrigger = 'manual'): Promise<VaultwardenSyncStatusDto> {
    const user = await this.findUserById(userId);
    const now = new Date();

    if (!this.enabled) {
      user.vaultwardenSync = {
        ...(user.vaultwardenSync || {}),
        provisioned: user.vaultwardenSync?.provisioned === true,
        provisionStatus: 'disabled',
        lastProvisionAttemptAt: now,
        lastProvisionMessage: 'Vaultwarden sync disabled by configuration'
      };
      await user.save();
      const pending = await this.pendingEntriesCount(user._id, user.vaultwardenSync?.lastSyncPreparedAt);
      return this.toStatusDto(user, pending);
    }

    const email = (user.email || '').trim().toLowerCase();
    if (!email) {
      throw new BadRequestException('User email is required for Vaultwarden provisioning');
    }

    const invite = await this.inviteVaultwardenUser(email);
    const isProvisioned = invite.ok || invite.alreadyExists;
    const nextProvisionedAt = isProvisioned ? now : user.vaultwardenSync?.lastProvisionedAt;

    user.vaultwardenSync = {
      ...(user.vaultwardenSync || {}),
      provisioned: isProvisioned || user.vaultwardenSync?.provisioned === true,
      provisionStatus: isProvisioned ? 'success' : 'error',
      lastProvisionAttemptAt: now,
      lastProvisionedAt: nextProvisionedAt,
      lastProvisionMessage: this.sanitizeOperationalMessage(invite.message, 220)
    };
    await user.save();

    await this.securityEvents.append({
      type: isProvisioned ? 'vaultwarden_user_provisioned' : 'vaultwarden_user_provision_failed',
      severity: isProvisioned ? 'info' : 'warn',
      message: `Vaultwarden provision ${isProvisioned ? 'ok' : 'failed'} for ${email} (${trigger})`,
      userId: String(user._id),
      emailMasked: this.maskEmail(email),
      metadata: {
        trigger,
        statusCode: invite.statusCode,
        alreadyExists: invite.alreadyExists
      }
    });

    const pending = await this.pendingEntriesCount(user._id, user.vaultwardenSync?.lastSyncPreparedAt);
    return this.toStatusDto(user, pending);
  }

  async prepareVaultwardenSyncCsv(
    userId: string,
    mode: PrepareMode = 'pending',
    options: PrepareOptions = {}
  ): Promise<VaultwardenSyncPrepareDto> {
    const user = await this.findUserById(userId);
    const selectedMode: PrepareMode = mode === 'all' ? 'all' : 'pending';
    const userObjectId = this.toObjectId(userId);
    const filter: {
      userId: Types.ObjectId;
      updatedAt?: { $gt: Date };
      _id?: { $nin: Types.ObjectId[] };
    } = { userId: userObjectId };

    const lastPreparedAt = user.vaultwardenSync?.lastSyncPreparedAt;
    if (selectedMode === 'pending' && lastPreparedAt instanceof Date) {
      filter.updatedAt = { $gt: lastPreparedAt };
    }
    const excluded = this.toObjectIds(options.excludeEntryIds || []);
    if (excluded.length) {
      filter._id = { $nin: excluded };
    }

    const entries = await this.vaultEntryModel.find(filter).sort({ updatedAt: -1 }).lean();
    const rows: string[] = [];
    const header = [
      'folder',
      'favorite',
      'type',
      'name',
      'notes',
      'fields',
      'reprompt',
      'login_uri',
      'login_username',
      'login_password',
      'login_totp'
    ];
    rows.push(header.map((value) => this.csvCell(value)).join(','));

    for (const entry of entries) {
      const id = String(entry._id);
      const secret = await this.vaultService.getEntrySecret(userId, id);
      const title = this.limitMessage(this.decryptDisplayField(entry.title, entry.titleEnc, entry.titleIv, entry.titleTag), 160) || `Entry ${id.slice(0, 8)}`;
      const username = this.limitMessage(
        this.decryptDisplayField(entry.username, entry.usernameEnc, entry.usernameIv, entry.usernameTag),
        160
      );
      const uri = this.limitMessage(this.decryptDisplayField(entry.uri || '', entry.uriEnc, entry.uriIv, entry.uriTag), 2048);
      const notes = this.limitMessage(this.vaultNotesValue(entry), 8000);

      const values = [
        'gg-project-internal',
        '0',
        'login',
        title,
        notes,
        '',
        '0',
        uri,
        username,
        secret.password || '',
        ''
      ];
      rows.push(values.map((value) => this.csvCell(value)).join(','));
    }

    const now = new Date();
    user.vaultwardenSync = {
      ...(user.vaultwardenSync || {}),
      provisioned: user.vaultwardenSync?.provisioned === true,
      provisionStatus: user.vaultwardenSync?.provisionStatus || 'never',
      lastSyncPreparedAt: now
    };
    await user.save();

    await this.securityEvents.append({
      type: 'vaultwarden_sync_csv_prepared',
      severity: 'info',
      message: `Prepared Vaultwarden sync CSV (${selectedMode})`,
      userId: String(user._id),
      emailMasked: this.maskEmail(user.email),
      metadata: {
        mode: selectedMode,
        count: entries.length
      }
    });

    return {
      filename: this.buildCsvFilename(selectedMode),
      csv: `${rows.join('\n')}\n`,
      count: entries.length,
      mode: selectedMode,
      preparedAt: now.toISOString()
    };
  }

  async syncNowForUser(userId: string, request: VaultwardenSyncRunRequestDto = {}): Promise<VaultwardenSyncRunDto> {
    const selectedMode: PrepareMode = request.mode === 'all' ? 'all' : 'pending';
    const provision = await this.ensureProvisionedForUser(userId, 'manual');
    if (!provision.enabled) {
      throw new BadRequestException('Vaultwarden sync is disabled by configuration');
    }
    if (!provision.provisioned) {
      const reason = (provision.lastProvisionMessage || '').trim();
      if (reason) {
        throw new BadRequestException(`Vaultwarden provisioning failed: ${reason}`);
      }
      throw new BadRequestException('Vaultwarden provisioning failed');
    }
    let pull: VaultwardenSyncPullDto | undefined;
    let excludedEntryIds: string[] = [];
    const pullCsv = (request.pullCsv || '').trim();
    if (pullCsv) {
      const pullResult = await this.pullVaultwardenCsvIntoInternal(userId, pullCsv, request.pullFilename);
      pull = pullResult.stats;
      excludedEntryIds = pullResult.touchedEntryIds;
    }

    const prepared = await this.prepareVaultwardenSyncCsv(userId, selectedMode, {
      excludeEntryIds: excludedEntryIds
    });
    const status = await this.getStatusForUser(userId);
    return {
      status,
      prepared,
      pull
    };
  }

  private decryptDisplayField(legacy: string | undefined, enc: string | undefined, iv: string | undefined, tag: string | undefined): string {
    if (enc && iv && tag) {
      try {
        const decrypted = this.vaultService.decryptStoredValue(enc, iv, tag);
        return (decrypted || '').trim();
      } catch {
        return (legacy || '').trim();
      }
    }
    return (legacy || '').trim();
  }

  private vaultNotesValue(entry: {
    notesEnc?: string;
    notesIv?: string;
    notesTag?: string;
  }): string {
    if (!entry.notesEnc || !entry.notesIv || !entry.notesTag) {
      return '';
    }
    try {
      return this.vaultService.decryptStoredValue(entry.notesEnc, entry.notesIv, entry.notesTag).trim();
    } catch {
      return '';
    }
  }

  private async pullVaultwardenCsvIntoInternal(
    userId: string,
    csvText: string,
    filename?: string
  ): Promise<PullSyncInternalResult> {
    const parsed = this.parseVaultwardenCsv(csvText);
    const existing = await this.vaultService.listEntries(userId);
    const existingByKey = new Map<string, VaultEntryDto>();
    const passwordByEntryId = new Map<string, string>();

    for (const entry of existing) {
      const key = this.normalizeSyncKey(entry.title, entry.username || '', entry.uri || '');
      if (key && !existingByKey.has(key)) {
        existingByKey.set(key, entry);
      }
    }

    let imported = 0;
    let updated = 0;
    let unchanged = 0;
    const touchedEntryIds = new Set<string>();

    for (const row of parsed.rows) {
      const key = this.normalizeSyncKey(row.title, row.username, row.uri);
      if (!key) {
        continue;
      }

      const current = existingByKey.get(key);
      if (!current) {
        const created = await this.vaultService.createEntry(userId, {
          title: row.title,
          username: row.username || undefined,
          uri: row.uri || undefined,
          password: row.password,
          notes: row.notes || undefined
        });
        imported += 1;
        touchedEntryIds.add(created.id);
        existingByKey.set(key, created);
        passwordByEntryId.set(created.id, row.password);
        continue;
      }

      let currentPassword = passwordByEntryId.get(current.id) || '';
      if (!currentPassword) {
        const secret = await this.vaultService.getEntrySecret(userId, current.id);
        currentPassword = secret.password || '';
        passwordByEntryId.set(current.id, currentPassword);
      }

      const nextTitle = this.limitMessage(row.title, 160);
      const nextUsername = this.limitMessage(row.username, 160);
      const nextUri = this.limitMessage(row.uri, 2048);
      const nextNotes = this.limitMessage(row.notes, 8000);

      const hasChanged =
        this.normalizeComparable(current.title) !== this.normalizeComparable(nextTitle) ||
        this.normalizeComparable(current.username || '') !== this.normalizeComparable(nextUsername) ||
        this.normalizeComparable(current.uri || '') !== this.normalizeComparable(nextUri) ||
        this.normalizeComparable(current.notes || '') !== this.normalizeComparable(nextNotes) ||
        currentPassword !== row.password;

      if (!hasChanged) {
        unchanged += 1;
        continue;
      }

      const changed = await this.vaultService.updateEntry(userId, current.id, {
        title: nextTitle,
        username: nextUsername,
        uri: nextUri,
        notes: nextNotes,
        password: row.password
      });
      updated += 1;
      touchedEntryIds.add(changed.id);
      existingByKey.set(key, changed);
      passwordByEntryId.set(changed.id, row.password);
    }

    const skipped = parsed.skippedMissingPassword + parsed.skippedUnsupportedType + parsed.skippedInvalid;
    const stats: VaultwardenSyncPullDto = {
      source: parsed.source,
      filename: (filename || '').trim() || undefined,
      rowsTotal: parsed.rowsTotal,
      rowsProcessed: parsed.rows.length,
      imported,
      updated,
      unchanged,
      skipped,
      skippedMissingPassword: parsed.skippedMissingPassword,
      skippedUnsupportedType: parsed.skippedUnsupportedType,
      skippedInvalid: parsed.skippedInvalid,
      pulledAt: new Date().toISOString()
    };

    const user = await this.findUserById(userId);
    await this.securityEvents.append({
      type: 'vaultwarden_sync_pull_applied',
      severity: 'info',
      message: `Applied Vaultwarden pull sync (${stats.rowsProcessed} rows)`,
      userId: String(user._id),
      emailMasked: this.maskEmail(user.email),
      metadata: {
        imported: stats.imported,
        updated: stats.updated,
        unchanged: stats.unchanged,
        skipped: stats.skipped
      }
    });

    return {
      stats,
      touchedEntryIds: Array.from(touchedEntryIds)
    };
  }

  private parseVaultwardenCsv(text: string): ParsedPullCsv {
    const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    if (!normalized) {
      throw new BadRequestException('Vaultwarden pull CSV is empty');
    }

    const firstLine = normalized.split('\n').find((line) => line.trim().length > 0) || '';
    const delimiter = this.detectCsvDelimiter(firstLine);
    const rowsMatrix = this.parseCsvMatrix(normalized, delimiter);
    if (!rowsMatrix.length) {
      throw new BadRequestException('Vaultwarden pull CSV has no rows');
    }

    const headers = rowsMatrix[0].map((header) => this.normalizeHeader(header));
    const titleIndex = this.firstHeaderIndex(headers, [
      'name',
      'title',
      'label',
      'item',
      'site',
      'origin'
    ]);
    const usernameIndex = this.firstHeaderIndex(headers, [
      'login_username',
      'username',
      'user',
      'email',
      'account'
    ]);
    const passwordIndex = this.firstHeaderIndex(headers, [
      'login_password',
      'password',
      'pass',
      'pwd',
      'mot_de_passe'
    ]);
    const uriIndex = this.firstHeaderIndex(headers, [
      'login_uri',
      'uri',
      'url',
      'website',
      'origin',
      'hostname',
      'host'
    ]);
    const notesIndex = this.firstHeaderIndex(headers, ['notes', 'note', 'description', 'comment', 'comments']);
    const typeIndex = this.firstHeaderIndex(headers, ['type', 'item_type']);

    if (passwordIndex < 0) {
      throw new BadRequestException('Vaultwarden pull CSV missing password column');
    }

    const rows: ParsedPullRow[] = [];
    let skippedMissingPassword = 0;
    let skippedUnsupportedType = 0;
    let skippedInvalid = 0;

    for (let i = 1; i < rowsMatrix.length; i += 1) {
      const row = rowsMatrix[i];
      if (!row.length || row.every((cell) => !(cell || '').trim())) {
        continue;
      }

      const type = (this.cell(row, typeIndex) || 'login').trim().toLowerCase();
      if (type && type !== 'login' && type !== '1') {
        skippedUnsupportedType += 1;
        continue;
      }

      const password = this.limitMessage(this.cell(row, passwordIndex), 4096);
      if (!password) {
        skippedMissingPassword += 1;
        continue;
      }

      const uri = this.limitMessage(this.cell(row, uriIndex), 2048);
      const username = this.limitMessage(this.cell(row, usernameIndex), 160);
      const notes = this.limitMessage(this.cell(row, notesIndex), 8000);
      const title = this.sanitizeImportedTitle(this.cell(row, titleIndex), uri, username);
      if (!title) {
        skippedInvalid += 1;
        continue;
      }

      rows.push({
        type: type || 'login',
        title,
        username,
        password,
        uri,
        notes
      });
    }

    return {
      source: 'vaultwarden_csv',
      rows,
      rowsTotal: Math.max(0, rowsMatrix.length - 1),
      skippedMissingPassword,
      skippedUnsupportedType,
      skippedInvalid
    };
  }

  private detectCsvDelimiter(headerLine: string): string {
    const comma = (headerLine.match(/,/g) || []).length;
    const semicolon = (headerLine.match(/;/g) || []).length;
    const tab = (headerLine.match(/\t/g) || []).length;
    if (semicolon > comma && semicolon >= tab) return ';';
    if (tab > comma && tab > semicolon) return '\t';
    return ',';
  }

  private parseCsvMatrix(text: string, delimiter: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (inQuotes) {
        if (char === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          cell += char;
        }
        continue;
      }

      if (char === '"') {
        inQuotes = true;
        continue;
      }

      if (char === delimiter) {
        row.push(cell);
        cell = '';
        continue;
      }

      if (char === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        continue;
      }

      cell += char;
    }

    row.push(cell);
    if (row.length && row.some((value) => value.length > 0)) {
      rows.push(row);
    }
    return rows;
  }

  private firstHeaderIndex(headers: string[], candidates: string[]): number {
    for (const candidate of candidates) {
      const idx = headers.indexOf(candidate);
      if (idx >= 0) {
        return idx;
      }
    }
    return -1;
  }

  private normalizeHeader(value: string): string {
    return (value || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  private cell(row: string[], index: number): string {
    if (index < 0 || index >= row.length) {
      return '';
    }
    return (row[index] || '').trim();
  }

  private normalizeSyncKey(title: string, username: string, uri: string): string {
    const normalizedTitle = this.normalizeComparable(title);
    const normalizedUsername = this.normalizeComparable(username);
    const normalizedUri = this.normalizeComparable(uri);
    if (!normalizedTitle && !normalizedUsername && !normalizedUri) {
      return '';
    }
    return `${normalizedTitle}|${normalizedUsername}|${normalizedUri}`;
  }

  private normalizeComparable(value: string): string {
    return (value || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  private sanitizeImportedTitle(rawTitle: string, uri: string, username: string): string {
    const direct = this.limitMessage((rawTitle || '').trim(), 160);
    if (direct) {
      return direct;
    }
    const uriLabel = this.importedTitleFromUri(uri);
    if (uriLabel) {
      return this.limitMessage(uriLabel, 160);
    }
    const usernameLabel = this.limitMessage((username || '').trim(), 160);
    if (usernameLabel) {
      return usernameLabel;
    }
    return '';
  }

  private importedTitleFromUri(uri: string): string {
    const raw = (uri || '').trim();
    if (!raw) {
      return '';
    }
    try {
      const parsed = new URL(raw);
      return parsed.hostname || raw.slice(0, 80);
    } catch {
      return raw.slice(0, 80);
    }
  }

  private async inviteVaultwardenUser(email: string): Promise<InviteResult> {
    if (!this.baseUrl) {
      return {
        ok: false,
        alreadyExists: false,
        statusCode: 0,
        message: 'VAULTWARDEN_BASE_URL is missing'
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const payload = JSON.stringify({ email });
    try {
      const response = await fetch(`${this.baseUrl}/admin/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        signal: controller.signal
      });
      const text = await response.text();
      const normalized = text.toLowerCase();
      if (response.ok) {
        return {
          ok: true,
          alreadyExists: false,
          statusCode: response.status,
          message: 'User created/invited in Vaultwarden'
        };
      }
      if (response.status === 409 && normalized.includes('already exists')) {
        return {
          ok: false,
          alreadyExists: true,
          statusCode: response.status,
          message: 'User already exists in Vaultwarden'
        };
      }
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          alreadyExists: false,
          statusCode: response.status,
          message: 'Vaultwarden admin endpoint denied access (check admin auth/token)'
        };
      }
      return {
        ok: false,
        alreadyExists: false,
        statusCode: response.status,
        message: this.limitMessage(`Vaultwarden invite failed (${response.status})`, 160)
      };
    } catch (error) {
      const message = this.sanitizeOperationalMessage(error instanceof Error ? error.message : String(error), 180);
      return {
        ok: false,
        alreadyExists: false,
        statusCode: 0,
        message: this.sanitizeOperationalMessage(`Vaultwarden invite request failed: ${message}`, 180)
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async pendingEntriesCount(userId: Types.ObjectId, since?: Date): Promise<number> {
    const filter: { userId: Types.ObjectId; updatedAt?: { $gt: Date } } = { userId };
    if (since instanceof Date) {
      filter.updatedAt = { $gt: since };
    }
    return this.vaultEntryModel.countDocuments(filter).exec();
  }

  private toStatusDto(user: UserDocument, pendingInternalEntries: number): VaultwardenSyncStatusDto {
    const state = user.vaultwardenSync || undefined;
    return {
      enabled: this.enabled,
      autoProvisionEnabled: this.autoProvisionEnabled,
      baseUrl: this.baseUrl,
      userEmail: user.email,
      provisioned: state?.provisioned === true,
      provisionStatus: state?.provisionStatus || (this.enabled ? 'never' : 'disabled'),
      lastProvisionAttemptAt: state?.lastProvisionAttemptAt?.toISOString(),
      lastProvisionedAt: state?.lastProvisionedAt?.toISOString(),
      lastProvisionMessage: state?.lastProvisionMessage || '',
      lastSyncPreparedAt: state?.lastSyncPreparedAt?.toISOString(),
      pendingInternalEntries
    };
  }

  private async findUserById(userId: string): Promise<UserDocument> {
    const objectId = this.toObjectId(userId);
    const user = await this.userModel.findById(objectId).exec();
    if (!user) {
      throw new BadRequestException('User not found');
    }
    return user;
  }

  private toObjectId(id: string): Types.ObjectId {
    try {
      return new Types.ObjectId(id);
    } catch {
      throw new BadRequestException('Invalid user id');
    }
  }

  private toObjectIds(ids: string[]): Types.ObjectId[] {
    const list: Types.ObjectId[] = [];
    for (const id of ids) {
      const raw = (id || '').trim();
      if (!raw || !Types.ObjectId.isValid(raw)) {
        continue;
      }
      list.push(new Types.ObjectId(raw));
    }
    return list;
  }

  private normalizeBaseUrl(value: string): string {
    const raw = (value || '').trim();
    if (!raw) {
      return '';
    }
    return raw.replace(/\/+$/g, '');
  }

  private buildCsvFilename(mode: PrepareMode): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return `gg-project-vaultwarden-sync-${mode}-${stamp}.csv`;
  }

  private csvCell(value: string): string {
    const escaped = (value || '').replace(/"/g, '""');
    return `"${escaped}"`;
  }

  private limitMessage(value: string, maxLength: number): string {
    const clean = (value || '').trim();
    if (clean.length <= maxLength) {
      return clean;
    }
    return `${clean.slice(0, Math.max(0, maxLength - 3))}...`;
  }

  private sanitizeOperationalMessage(value: string, maxLength: number): string {
    const sanitized = (value || '')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+\b/gi, 'Bearer [redacted]')
      .replace(/\b(access[_-]?token|refresh[_-]?token|password|secret|token)=([^&\s]+)/gi, '$1=[redacted]')
      .replace(
        /(["']?(?:access[_-]?token|refresh[_-]?token|password|secret|token)["']?\s*:\s*["'])[^"']+(["'])/gi,
        '$1[redacted]$2'
      );
    return this.limitMessage(sanitized, maxLength);
  }

  private maskEmail(email: string): string {
    const normalized = (email || '').trim().toLowerCase();
    const split = normalized.split('@');
    if (split.length !== 2) {
      return 'unknown';
    }
    const local = split[0];
    const domain = split[1];
    const prefix = local.length <= 2 ? `${local.slice(0, 1)}*` : `${local.slice(0, 2)}***`;
    return `${prefix}@${domain}`;
  }
}
