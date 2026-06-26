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
});
