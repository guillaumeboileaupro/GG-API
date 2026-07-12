import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { appConfig } from '../common/config';
import { VaultwardenBridgeService } from './vaultwarden-bridge.service';

type AnyObj = Record<string, any>;

const USER_ID = '507f1f77bcf86cd799439011';

const makeUser = (overrides: AnyObj = {}) => ({
  _id: overrides._id ?? new Types.ObjectId(USER_ID),
  email: overrides.email ?? 'user@example.com',
  vaultwardenSync: overrides.vaultwardenSync,
  save: jest.fn().mockResolvedValue(undefined)
});

describe('VaultwardenBridgeService', () => {
  let userModel: AnyObj;
  let vaultEntryModel: AnyObj;
  let vaultService: AnyObj;
  let securityEvents: AnyObj;
  let service: VaultwardenBridgeService;
  const originalEnabled = appConfig.vaultwardenSyncEnabled;
  const originalAutoProvision = appConfig.vaultwardenSyncAutoProvision;
  const originalBaseUrl = appConfig.vaultwardenBaseUrl;
  const originalTimeout = appConfig.vaultwardenSyncTimeoutMs;

  const createService = () =>
    new VaultwardenBridgeService(
      userModel as any,
      vaultEntryModel as any,
      vaultService as any,
      securityEvents as any
    );

  beforeEach(() => {
    userModel = {
      findById: jest.fn()
    };
    vaultEntryModel = {
      countDocuments: jest.fn(),
      find: jest.fn()
    };
    vaultService = {
      decryptStoredValue: jest.fn(),
      listEntries: jest.fn(),
      getEntrySecret: jest.fn(),
      createEntry: jest.fn(),
      updateEntry: jest.fn()
    };
    securityEvents = {
      append: jest.fn().mockResolvedValue(undefined)
    };
    appConfig.vaultwardenSyncEnabled = true;
    appConfig.vaultwardenSyncAutoProvision = true;
    appConfig.vaultwardenBaseUrl = 'http://vaultwarden/';
    appConfig.vaultwardenSyncTimeoutMs = 8000;
    service = createService();
  });

  afterEach(() => {
    appConfig.vaultwardenSyncEnabled = originalEnabled;
    appConfig.vaultwardenSyncAutoProvision = originalAutoProvision;
    appConfig.vaultwardenBaseUrl = originalBaseUrl;
    appConfig.vaultwardenSyncTimeoutMs = originalTimeout;
    jest.restoreAllMocks();
  });

  it('getStatusForUser returns the mapped sync state and pending count', async () => {
    const user = makeUser({
      vaultwardenSync: {
        provisioned: true,
        provisionStatus: 'success',
        lastProvisionAttemptAt: new Date('2024-01-01T00:00:00.000Z'),
        lastProvisionedAt: new Date('2024-01-02T00:00:00.000Z'),
        lastProvisionMessage: 'done',
        lastSyncPreparedAt: new Date('2024-01-03T00:00:00.000Z')
      }
    });
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(4) });

    const result = await service.getStatusForUser(USER_ID);

    expect(result).toEqual({
      enabled: true,
      autoProvisionEnabled: true,
      baseUrl: 'http://vaultwarden',
      userEmail: 'user@example.com',
      provisioned: true,
      provisionStatus: 'success',
      lastProvisionAttemptAt: '2024-01-01T00:00:00.000Z',
      lastProvisionedAt: '2024-01-02T00:00:00.000Z',
      lastProvisionMessage: 'done',
      lastSyncPreparedAt: '2024-01-03T00:00:00.000Z',
      pendingInternalEntries: 4
    });
  });

  it('getStatusForUser falls back to a never state when sync metadata is absent', async () => {
    const user = makeUser({ vaultwardenSync: undefined });
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(0) });

    const result = await service.getStatusForUser(USER_ID);

    expect(result).toEqual(
      expect.objectContaining({
        provisioned: false,
        provisionStatus: 'never',
        lastProvisionAttemptAt: undefined,
        lastProvisionedAt: undefined,
        lastSyncPreparedAt: undefined,
        pendingInternalEntries: 0
      })
    );
  });

  it('ensureProvisionedForUser marks the user disabled when sync is turned off', async () => {
    appConfig.vaultwardenSyncEnabled = false;
    appConfig.vaultwardenSyncAutoProvision = false;
    service = createService();
    const user = makeUser();
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(0) });

    const result = await service.ensureProvisionedForUser(USER_ID);

    expect(user.save).toHaveBeenCalled();
    expect(result.enabled).toBe(false);
    expect(result.provisionStatus).toBe('disabled');
    expect(result.lastProvisionMessage).toContain('disabled');
    expect(securityEvents.append).not.toHaveBeenCalled();
  });

  it('autoProvisionUser no-ops when disabled and swallows provisioning errors', async () => {
    appConfig.vaultwardenSyncAutoProvision = false;
    service = createService();
    const ensureSpy = jest.spyOn(service, 'ensureProvisionedForUser');

    await expect(service.autoProvisionUser(USER_ID, 'login')).resolves.toBeUndefined();
    expect(ensureSpy).not.toHaveBeenCalled();

    appConfig.vaultwardenSyncAutoProvision = true;
    service = createService();
    jest.spyOn(service, 'ensureProvisionedForUser').mockRejectedValueOnce(new Error('network down'));

    await expect(service.autoProvisionUser(USER_ID, 'register')).resolves.toBeUndefined();
  });

  it('normalizes constructor config and logs non-Error auto-provision failures', async () => {
    appConfig.vaultwardenBaseUrl = ' http://vaultwarden/// ';
    appConfig.vaultwardenSyncTimeoutMs = Number.NaN as any;
    service = createService();

    expect((service as any).baseUrl).toBe('http://vaultwarden');
    expect((service as any).timeoutMs).toBe(8000);

    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(service, 'ensureProvisionedForUser').mockRejectedValueOnce('offline as string');

    await expect(service.autoProvisionUser(USER_ID, 'login')).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('offline as string'));
  });

  it('redacts tokens and secrets from auto-provision warning logs', async () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    jest
      .spyOn(service, 'ensureProvisionedForUser')
      .mockRejectedValueOnce(new Error('Bearer abc123 access_token=def456 refresh_token=ghi789 password=hunter2'));

    await expect(service.autoProvisionUser(USER_ID, 'login')).resolves.toBeUndefined();

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Bearer [redacted]'));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('access_token=[redacted]'));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('refresh_token=[redacted]'));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('password=[redacted]'));
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('abc123'));
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('def456'));
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('ghi789'));
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('hunter2'));
  });

  it('falls back to the default base url and clamps tiny timeouts', () => {
    appConfig.vaultwardenBaseUrl = '';
    appConfig.vaultwardenSyncTimeoutMs = 10;
    service = createService();

    expect((service as any).baseUrl).toBe('http://vaultwarden');
    expect((service as any).timeoutMs).toBe(1000);
  });

  it('uses the default prepare mode when none is provided', async () => {
    const user = makeUser();
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([])
      })
    });

    const result = await service.prepareVaultwardenSyncCsv(USER_ID);

    expect(result.mode).toBe('pending');
  });

  it('ensureProvisionedForUser rejects users without email', async () => {
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(makeUser({ email: '   ' })) });

    await expect(service.ensureProvisionedForUser(USER_ID)).rejects.toThrow('User email is required');
  });

  it('prepareVaultwardenSyncCsv exports rows and excludes selected entries', async () => {
    const user = makeUser();
    const entryId = '507f1f77bcf86cd799439012';
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            _id: new Types.ObjectId(entryId),
            title: 'Legacy title',
            username: '',
            uri: '',
            titleEnc: 'enc-title',
            titleIv: 'iv-title',
            titleTag: 'tag-title',
            usernameEnc: 'enc-user',
            usernameIv: 'iv-user',
            usernameTag: 'tag-user',
            uriEnc: 'enc-uri',
            uriIv: 'iv-uri',
            uriTag: 'tag-uri',
            notesEnc: 'enc-notes',
            notesIv: 'iv-notes',
            notesTag: 'tag-notes'
          }
        ])
      })
    });
    vaultService.getEntrySecret.mockResolvedValue({ id: entryId, password: 'Sup3rSecret!' });
    vaultService.decryptStoredValue
      .mockReturnValueOnce('Title')
      .mockReturnValueOnce('alice')
      .mockReturnValueOnce('https://example.com')
      .mockReturnValueOnce('note');

    const result = await service.prepareVaultwardenSyncCsv(USER_ID, 'pending', {
      excludeEntryIds: ['bad-id', entryId]
    });

    expect(vaultEntryModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: expect.any(Types.ObjectId),
        _id: { $nin: [new Types.ObjectId(entryId)] }
      })
    );
    expect(user.save).toHaveBeenCalled();
    expect(securityEvents.append).toHaveBeenCalled();
    expect(result.filename).toContain('gg-project-vaultwarden-sync-pending-');
    expect(result.count).toBe(1);
    expect(result.csv).toContain('"Title"');
    expect(result.csv).toContain('"alice"');
    expect(result.csv).toContain('"Sup3rSecret!"');
  });

  it('prepareVaultwardenSyncCsv applies the pending updatedAt filter from the last sync timestamp', async () => {
    const lastSyncPreparedAt = new Date('2024-01-04T00:00:00.000Z');
    const user = makeUser({
      vaultwardenSync: {
        provisioned: true,
        provisionStatus: 'success',
        lastSyncPreparedAt
      }
    });
    const lean = jest.fn().mockResolvedValue([]);
    const sort = jest.fn().mockReturnValue({ lean });
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.find.mockReturnValue({ sort });

    await service.prepareVaultwardenSyncCsv(USER_ID, 'pending');

    expect(vaultEntryModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: expect.any(Types.ObjectId),
        updatedAt: { $gt: lastSyncPreparedAt }
      })
    );
    expect(sort).toHaveBeenCalledWith({ updatedAt: -1 });
  });

  it('prepareVaultwardenSyncCsv supports all mode and falls back to generated titles', async () => {
    const user = makeUser({
      vaultwardenSync: {
        provisioned: true,
        provisionStatus: 'success'
      }
    });
    const entryId = '507f1f77bcf86cd799439099';
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            _id: new Types.ObjectId(entryId),
            title: '   ',
            username: '',
            uri: '',
            titleEnc: 'enc-title',
            titleIv: 'iv-title',
            titleTag: 'tag-title'
          }
        ])
      })
    });
    vaultService.decryptStoredValue.mockReturnValue('');
    vaultService.getEntrySecret.mockResolvedValue({ id: entryId, password: '' });

    const result = await service.prepareVaultwardenSyncCsv(USER_ID, 'all');

    expect(vaultEntryModel.find).toHaveBeenCalledWith({
      userId: expect.any(Types.ObjectId)
    });
    expect(result.mode).toBe('all');
    expect(result.csv).toContain('"Entry 507f1f77"');
    expect(result.csv).toContain('"gg-project-internal"');
  });

  it('syncNowForUser applies pull CSV then prepares a filtered export', async () => {
    const user = makeUser({
      vaultwardenSync: { provisioned: true, provisionStatus: 'success' }
    });
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(0) });
    jest.spyOn(service as any, 'inviteVaultwardenUser').mockResolvedValue({
      ok: true,
      alreadyExists: false,
      statusCode: 200,
      message: 'ok'
    });
    jest.spyOn(service as any, 'prepareVaultwardenSyncCsv').mockResolvedValue({
      filename: 'sync.csv',
      csv: 'a,b\n',
      count: 1,
      mode: 'pending',
      preparedAt: '2024-01-01T00:00:00.000Z'
    });
    jest.spyOn(service as any, 'pullVaultwardenCsvIntoInternal').mockResolvedValue({
      stats: {
        source: 'vaultwarden_csv',
        rowsTotal: 1,
        rowsProcessed: 1,
        imported: 1,
        updated: 0,
        unchanged: 0,
        skipped: 0,
        skippedMissingPassword: 0,
        skippedUnsupportedType: 0,
        skippedInvalid: 0,
        pulledAt: '2024-01-01T00:00:00.000Z'
      },
      touchedEntryIds: ['507f1f77bcf86cd799439013']
    });

    const result = await service.syncNowForUser(USER_ID, {
      pullCsv: 'name,login_password\nTest,secret',
      pullFilename: 'import.csv'
    });

    expect((service as any).pullVaultwardenCsvIntoInternal).toHaveBeenCalled();
    expect((service as any).prepareVaultwardenSyncCsv).toHaveBeenCalledWith(USER_ID, 'pending', {
      excludeEntryIds: ['507f1f77bcf86cd799439013']
    });
    expect(result.prepared.filename).toBe('sync.csv');
    expect(result.pull?.imported).toBe(1);
  });

  it('syncNowForUser forwards all mode without a pull payload', async () => {
    jest.spyOn(service, 'ensureProvisionedForUser').mockResolvedValue({
      enabled: true,
      autoProvisionEnabled: true,
      baseUrl: 'http://vaultwarden',
      userEmail: 'user@example.com',
      provisioned: true,
      provisionStatus: 'success',
      lastProvisionMessage: 'ok',
      pendingInternalEntries: 0
    } as any);
    jest.spyOn(service as any, 'prepareVaultwardenSyncCsv').mockResolvedValue({
      filename: 'all.csv',
      csv: 'csv',
      count: 0,
      mode: 'all',
      preparedAt: '2024-01-01T00:00:00.000Z'
    });
    jest.spyOn(service, 'getStatusForUser').mockResolvedValue({ enabled: true } as any);

    const result = await service.syncNowForUser(USER_ID, { mode: 'all' });

    expect((service as any).prepareVaultwardenSyncCsv).toHaveBeenCalledWith(USER_ID, 'all', {
      excludeEntryIds: []
    });
    expect(result.pull).toBeUndefined();
    expect(result.prepared.mode).toBe('all');
  });

  it('syncNowForUser rejects disabled and failed provisioning states', async () => {
    jest.spyOn(service, 'ensureProvisionedForUser').mockResolvedValueOnce({
      enabled: false,
      autoProvisionEnabled: false,
      baseUrl: '',
      userEmail: 'user@example.com',
      provisioned: false,
      provisionStatus: 'disabled',
      lastProvisionMessage: 'disabled',
      pendingInternalEntries: 0
    });

    await expect(service.syncNowForUser(USER_ID)).rejects.toThrow('Vaultwarden sync is disabled by configuration');

    jest.spyOn(service, 'ensureProvisionedForUser').mockResolvedValueOnce({
      enabled: true,
      autoProvisionEnabled: true,
      baseUrl: 'http://vaultwarden',
      userEmail: 'user@example.com',
      provisioned: false,
      provisionStatus: 'error',
      lastProvisionMessage: 'denied',
      pendingInternalEntries: 0
    });

    await expect(service.syncNowForUser(USER_ID)).rejects.toThrow('Vaultwarden provisioning failed: denied');

    jest.spyOn(service, 'ensureProvisionedForUser').mockResolvedValueOnce({
      enabled: true,
      autoProvisionEnabled: true,
      baseUrl: 'http://vaultwarden',
      userEmail: 'user@example.com',
      provisioned: false,
      provisionStatus: 'error',
      lastProvisionMessage: '',
      pendingInternalEntries: 0
    });

    await expect(service.syncNowForUser(USER_ID)).rejects.toThrow('Vaultwarden provisioning failed');
  });

  it('parses Vaultwarden CSV rows and tracks skipped categories', () => {
    const csv = [
      'type;name;login_username;login_password;login_uri;notes',
      'login;GitHub;alice;secret123;https://github.com;note',
      'card;Ignore;alice;secret123;https://github.com;note',
      'login;NoPass;alice;;https://example.com;',
      'login;;;secret456;https://example.com;'
    ].join('\n');

    const parsed = (service as any).parseVaultwardenCsv(csv);

    expect(parsed.rowsTotal).toBe(4);
    expect(parsed.rows).toEqual([
      {
        type: 'login',
        title: 'GitHub',
        username: 'alice',
        password: 'secret123',
        uri: 'https://github.com',
        notes: 'note'
      },
      {
        type: 'login',
        title: 'example.com',
        username: '',
        password: 'secret456',
        uri: 'https://example.com',
        notes: ''
      }
    ]);
    expect(parsed.skippedUnsupportedType).toBe(1);
    expect(parsed.skippedMissingPassword).toBe(1);
    expect(parsed.skippedInvalid).toBe(0);
  });

  it('parses quoted CSV cells, tab delimiters and invalid rows', () => {
    const csv = [
      'type\tname\tlogin_username\tlogin_password\tlogin_uri\tnotes',
      '1\t"Title ""quoted"""\tada\tsecret\tbad uri\t"multi',
      'line"',
      'login\t\t\tsecret2\t\t',
      'login\t\tuser-only\tsecret3\t\t'
    ].join('\n');

    const parsed = (service as any).parseVaultwardenCsv(csv);

    expect(parsed.rowsTotal).toBe(3);
    expect(parsed.rows).toEqual([
      {
        type: '1',
        title: 'Title "quoted"',
        username: 'ada',
        password: 'secret',
        uri: 'bad uri',
        notes: 'multi\nline'
      },
      {
        type: 'login',
        title: 'user-only',
        username: 'user-only',
        password: 'secret3',
        uri: '',
        notes: ''
      }
    ]);
    expect(parsed.skippedInvalid).toBe(1);
  });

  it('rejects pull CSV without a password column', () => {
    expect(() => (service as any).parseVaultwardenCsv('name,username\nSite,ada')).toThrow('Vaultwarden pull CSV missing password column');
  });

  it('pullVaultwardenCsvIntoInternal imports, updates and skips unchanged rows', async () => {
    const existing = [
      { id: 'entry-1', title: 'GitHub', username: 'alice', uri: 'https://github.com', notes: 'old' },
      { id: 'entry-2', title: 'GitLab', username: 'bob', uri: 'https://gitlab.com', notes: 'same' }
    ];
    vaultService.listEntries.mockResolvedValue(existing);
    vaultService.getEntrySecret
      .mockResolvedValueOnce({ id: 'entry-1', password: 'old-pass' })
      .mockResolvedValueOnce({ id: 'entry-2', password: 'same-pass' });
    vaultService.createEntry.mockResolvedValue({
      id: 'entry-3',
      title: 'New',
      username: 'carol',
      uri: 'https://new.example',
      notes: ''
    });
    vaultService.updateEntry.mockResolvedValue({
      id: 'entry-1',
      title: 'GitHub',
      username: 'alice',
      uri: 'https://github.com',
      notes: 'new'
    });
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(makeUser()) });

    const csv = [
      'name,login_username,login_password,login_uri,notes',
      'GitHub,alice,new-pass,https://github.com,new',
      'GitLab,bob,same-pass,https://gitlab.com,same',
      'New,carol,secret999,https://new.example,'
    ].join('\n');

    const result = await (service as any).pullVaultwardenCsvIntoInternal(USER_ID, csv, 'pull.csv');

    expect(vaultService.createEntry).toHaveBeenCalledWith(USER_ID, {
      title: 'New',
      username: 'carol',
      uri: 'https://new.example',
      password: 'secret999',
      notes: undefined
    });
    expect(vaultService.updateEntry).toHaveBeenCalledWith(USER_ID, 'entry-1', {
      title: 'GitHub',
      username: 'alice',
      uri: 'https://github.com',
      notes: 'new',
      password: 'new-pass'
    });
    expect(result.stats.imported).toBe(1);
    expect(result.stats.updated).toBe(1);
    expect(result.stats.unchanged).toBe(1);
    expect(result.touchedEntryIds.sort()).toEqual(['entry-1', 'entry-3']);
    expect(securityEvents.append).toHaveBeenCalled();
  });

  it('validates bad user ids and empty CSV pulls', async () => {
    await expect(service.getStatusForUser('bad-id')).rejects.toBeInstanceOf(BadRequestException);
    expect(() => (service as any).parseVaultwardenCsv('   ')).toThrow(BadRequestException);
  });

  it('rejects missing users and defensively handles empty parsed matrices', async () => {
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(null) });

    await expect(service.getStatusForUser(USER_ID)).rejects.toThrow('User not found');

    const parseCsvMatrixSpy = jest.spyOn(service as any, 'parseCsvMatrix').mockReturnValue([]);
    expect(() => (service as any).parseVaultwardenCsv('name,login_password\nSite,secret')).toThrow(
      'Vaultwarden pull CSV has no rows'
    );
    parseCsvMatrixSpy.mockRestore();
  });

  it('maps Vaultwarden invite responses and helper fallbacks', async () => {
    const fetchMock = jest.fn();
    const originalFetch = global.fetch;
    (global as any).fetch = fetchMock;

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: jest.fn().mockResolvedValue('')
    });
    await expect((service as any).inviteVaultwardenUser('user@example.com')).resolves.toMatchObject({
      ok: true,
      alreadyExists: false,
      statusCode: 200
    });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      text: jest.fn().mockResolvedValue('User already exists')
    });
    await expect((service as any).inviteVaultwardenUser('user@example.com')).resolves.toMatchObject({
      ok: false,
      alreadyExists: true,
      statusCode: 409
    });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: jest.fn().mockResolvedValue('forbidden')
    });
    await expect((service as any).inviteVaultwardenUser('user@example.com')).resolves.toMatchObject({
      ok: false,
      alreadyExists: false,
      statusCode: 403,
      message: 'Vaultwarden admin endpoint denied access (check admin auth/token)'
    });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: jest.fn().mockResolvedValue('boom')
    });
    await expect((service as any).inviteVaultwardenUser('user@example.com')).resolves.toMatchObject({
      ok: false,
      statusCode: 500,
      message: 'Vaultwarden invite failed (500)'
    });

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect((service as any).inviteVaultwardenUser('user@example.com')).resolves.toMatchObject({
      ok: false,
      statusCode: 0,
      message: 'Vaultwarden invite request failed: offline'
    });

    fetchMock.mockRejectedValueOnce('offline as string');
    await expect((service as any).inviteVaultwardenUser('user@example.com')).resolves.toMatchObject({
      ok: false,
      statusCode: 0,
      message: 'Vaultwarden invite request failed: offline as string'
    });

    fetchMock.mockRejectedValueOnce(new Error('Bearer abc123 access_token=def456 refresh_token=ghi789 password=hunter2'));
    await expect((service as any).inviteVaultwardenUser('user@example.com')).resolves.toMatchObject({
      ok: false,
      statusCode: 0,
      message:
        'Vaultwarden invite request failed: Bearer [redacted] access_token=[redacted] refresh_token=[redacted] password=[redacted]'
    });

    appConfig.vaultwardenBaseUrl = '   ';
    service = createService();
    await expect((service as any).inviteVaultwardenUser('user@example.com')).resolves.toMatchObject({
      ok: false,
      statusCode: 0,
      message: 'VAULTWARDEN_BASE_URL is missing'
    });

    (global as any).fetch = originalFetch;
  });

  it('returns a sanitized timeout-like result when the Vaultwarden invite request fails', async () => {
    const fetchMock = jest.fn().mockRejectedValueOnce(new Error('request timed out'));
    const originalFetch = global.fetch;
    (global as any).fetch = fetchMock;
    appConfig.vaultwardenSyncTimeoutMs = 25;
    service = createService();

    try {
      await expect((service as any).inviteVaultwardenUser('user@example.com')).resolves.toMatchObject({
        ok: false,
        alreadyExists: false,
        statusCode: 0,
        message: 'Vaultwarden invite request failed: request timed out'
      });
    } finally {
      (global as any).fetch = originalFetch;
    }
  });

  it('preserves the previous provisioned timestamp on provisioning failures', async () => {
    const previousProvisionedAt = new Date('2024-01-10T00:00:00.000Z');
    const user = makeUser({
      vaultwardenSync: {
        provisioned: false,
        provisionStatus: 'error',
        lastProvisionedAt: previousProvisionedAt
      }
    });
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(2) });
    jest.spyOn(service as any, 'inviteVaultwardenUser').mockResolvedValue({
      ok: false,
      alreadyExists: false,
      statusCode: 503,
      message: 'service unavailable'
    });

    const result = await service.ensureProvisionedForUser(USER_ID);

    expect(result.provisioned).toBe(false);
    expect(result.provisionStatus).toBe('error');
    expect(result.lastProvisionedAt).toBe(previousProvisionedAt.toISOString());
    expect(securityEvents.append).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'vaultwarden_user_provision_failed'
      })
    );
  });

  it('stores a redacted provision failure message for later manual sync errors', async () => {
    const user = makeUser({
      vaultwardenSync: {
        provisioned: false,
        provisionStatus: 'error'
      }
    });
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(0) });
    jest.spyOn(service as any, 'inviteVaultwardenUser').mockResolvedValue({
      ok: false,
      alreadyExists: false,
      statusCode: 503,
      message: 'Bearer abc123 access_token=def456 refresh_token=ghi789 password=hunter2'
    });

    const result = await service.ensureProvisionedForUser(USER_ID);

    expect(result.lastProvisionMessage).toContain('Bearer [redacted]');
    expect(result.lastProvisionMessage).toContain('access_token=[redacted]');
    expect(result.lastProvisionMessage).not.toContain('abc123');
    expect(result.lastProvisionMessage).not.toContain('def456');
    expect(result.lastProvisionMessage).not.toContain('ghi789');
    expect(result.lastProvisionMessage).not.toContain('hunter2');
  });

  it('lowercases user emails during provisioning and keeps a previous provisioned flag when an invite fails', async () => {
    const user = makeUser({
      email: ' User@Example.COM ',
      vaultwardenSync: {
        provisioned: true,
        provisionStatus: 'success'
      }
    });
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.countDocuments.mockReturnValue({ exec: () => Promise.resolve(1) });
    jest.spyOn(service as any, 'inviteVaultwardenUser').mockResolvedValue({
      ok: false,
      alreadyExists: false,
      statusCode: 500,
      message: 'denied'
    });

    const result = await service.ensureProvisionedForUser(USER_ID, 'login');

    expect((service as any).inviteVaultwardenUser).toHaveBeenCalledWith('user@example.com');
    expect(result.provisioned).toBe(true);
    expect(result.userEmail).toBe(' User@Example.COM ');
    expect(securityEvents.append).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('user@example.com')
      })
    );
  });

  it('covers private display and formatting helpers', () => {
    vaultService.decryptStoredValue.mockImplementationOnce(() => {
      throw new Error('bad cipher');
    });
    expect((service as any).decryptDisplayField(' legacy ', 'enc', 'iv', 'tag')).toBe('legacy');
    expect((service as any).decryptDisplayField(' legacy only ', undefined, undefined, undefined)).toBe('legacy only');

    vaultService.decryptStoredValue.mockImplementationOnce(() => {
      throw new Error('bad notes');
    });
    expect((service as any).vaultNotesValue({ notesEnc: 'enc', notesIv: 'iv', notesTag: 'tag' })).toBe('');
    expect((service as any).vaultNotesValue({ notesEnc: 'enc' })).toBe('');
    expect((service as any).normalizeSyncKey('', '', '')).toBe('');
    expect((service as any).normalizeBaseUrl('  http://vaultwarden/// ')).toBe('http://vaultwarden');
    expect((service as any).normalizeBaseUrl('   ')).toBe('');
    expect((service as any).limitMessage('abcdef', 5)).toBe('ab...');
    expect((service as any).maskEmail('not-an-email')).toBe('unknown');
    expect((service as any).maskEmail('a@example.com')).toBe('a*@example.com');
    expect((service as any).importedTitleFromUri('notaurl-but-long')).toBe('notaurl-but-long');
  });

  it('covers remaining Vaultwarden helper branches directly', () => {
    expect((service as any).normalizeHeader(' Mot de passe ')).toBe('mot_de_passe');
    expect((service as any).normalizeHeader(undefined)).toBe('');
    expect((service as any).importedTitleFromUri('https://demo.example/path')).toBe('demo.example');
    expect((service as any).importedTitleFromUri('mailto:test@example.com')).toBe('mailto:test@example.com');
    expect((service as any).maskEmail('abcdef@example.com')).toBe('ab***@example.com');
    expect((service as any).toObjectIds([undefined as any, ' ', 'bad-id', USER_ID])).toEqual([new Types.ObjectId(USER_ID)]);
    expect((service as any).toStatusDto(makeUser({ vaultwardenSync: undefined }), 0)).toEqual(
      expect.objectContaining({
        provisionStatus: 'never'
      })
    );

    appConfig.vaultwardenSyncEnabled = false;
    appConfig.vaultwardenSyncAutoProvision = false;
    service = createService();
    expect((service as any).toStatusDto(makeUser({ vaultwardenSync: undefined }), 0)).toEqual(
      expect.objectContaining({
        provisionStatus: 'disabled'
      })
    );
    expect((service as any).normalizeBaseUrl(undefined)).toBe('');
    vaultService.decryptStoredValue.mockImplementationOnce(() => {
      throw new Error('bad cipher');
    });
    expect((service as any).decryptDisplayField(undefined, 'enc', 'iv', 'tag')).toBe('');
  });

  it('skips pull rows without a sync key and ignores blank CSV rows', async () => {
    const parseVaultwardenCsvSpy = jest.spyOn(service as any, 'parseVaultwardenCsv').mockReturnValue({
      source: 'vaultwarden_csv',
      rowsTotal: 2,
      rows: [
        {
          type: 'login',
          title: '',
          username: '',
          password: 'secret',
          uri: '',
          notes: ''
        }
      ],
      skippedMissingPassword: 0,
      skippedUnsupportedType: 0,
      skippedInvalid: 0
    });
    vaultService.listEntries.mockResolvedValue([]);
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(makeUser()) });

    const pullResult = await (service as any).pullVaultwardenCsvIntoInternal(USER_ID, 'ignored');

    expect(vaultService.createEntry).not.toHaveBeenCalled();
    expect(vaultService.updateEntry).not.toHaveBeenCalled();
    expect(pullResult.stats.rowsProcessed).toBe(1);
    expect(pullResult.stats.imported).toBe(0);
    expect(pullResult.touchedEntryIds).toEqual([]);

    parseVaultwardenCsvSpy.mockRestore();
    const parsed = (service as any).parseVaultwardenCsv([
      'name,login_password,login_uri',
      ',,',
      'Site,secret,https://example.com'
    ].join('\n'));
    expect(parsed.rows).toEqual([
      {
        type: 'login',
        title: 'Site',
        username: '',
        password: 'secret',
        uri: 'https://example.com',
        notes: ''
      }
    ]);
  });

  it('normalizes invalid prepare modes and parses CSV files with a blank first line', async () => {
    const user = makeUser({
      vaultwardenSync: {
        provisioned: true,
        provisionStatus: 'success'
      }
    });
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });
    vaultEntryModel.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([])
      })
    });

    const prepared = await service.prepareVaultwardenSyncCsv(USER_ID, 'weird' as any);

    expect(prepared.mode).toBe('pending');

    const parsed = (service as any).parseVaultwardenCsv([
      '',
      'name,login_password',
      'Site,secret'
    ].join('\n'));
    expect(parsed.rows).toEqual([
      {
        type: 'login',
        title: 'Site',
        username: '',
        password: 'secret',
        uri: '',
        notes: ''
      }
    ]);
  });
});
