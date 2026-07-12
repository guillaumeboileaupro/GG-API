import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { VaultService } from './vault.service';

type AnyObj = Record<string, any>;

const USER_ID = '507f1f77bcf86cd799439011';
const ENTRY_ID = '507f1f77bcf86cd799439012';
const OTHER_USER_ID = '507f1f77bcf86cd799439099';

const makeVaultDoc = (overrides: AnyObj = {}) => {
  const doc: AnyObj = {
    _id: overrides._id ?? new Types.ObjectId(ENTRY_ID),
    userId: overrides.userId ?? new Types.ObjectId(USER_ID),
    title: overrides.title ?? '',
    username: overrides.username ?? '',
    uri: overrides.uri ?? '',
    titleEnc: overrides.titleEnc ?? '',
    titleIv: overrides.titleIv ?? '',
    titleTag: overrides.titleTag ?? '',
    usernameEnc: overrides.usernameEnc ?? '',
    usernameIv: overrides.usernameIv ?? '',
    usernameTag: overrides.usernameTag ?? '',
    uriEnc: overrides.uriEnc ?? '',
    uriIv: overrides.uriIv ?? '',
    uriTag: overrides.uriTag ?? '',
    passwordEnc: overrides.passwordEnc ?? '',
    passwordIv: overrides.passwordIv ?? '',
    passwordTag: overrides.passwordTag ?? '',
    notesEnc: overrides.notesEnc ?? '',
    notesIv: overrides.notesIv ?? '',
    notesTag: overrides.notesTag ?? '',
    createdAt: overrides.createdAt,
    updatedAt: overrides.updatedAt,
    save: jest.fn().mockResolvedValue(undefined)
  };
  doc.toObject = jest.fn(() => ({
    _id: doc._id,
    title: doc.title,
    username: doc.username,
    uri: doc.uri,
    titleEnc: doc.titleEnc,
    titleIv: doc.titleIv,
    titleTag: doc.titleTag,
    usernameEnc: doc.usernameEnc,
    usernameIv: doc.usernameIv,
    usernameTag: doc.usernameTag,
    uriEnc: doc.uriEnc,
    uriIv: doc.uriIv,
    uriTag: doc.uriTag,
    passwordEnc: doc.passwordEnc,
    passwordIv: doc.passwordIv,
    passwordTag: doc.passwordTag,
    notesEnc: doc.notesEnc,
    notesIv: doc.notesIv,
    notesTag: doc.notesTag,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  }));
  return doc;
};

describe('VaultService', () => {
  let service: VaultService;
  let vaultModel: AnyObj;

  beforeEach(() => {
    vaultModel = {
      find: jest.fn(),
      create: jest.fn(),
      findOne: jest.fn(),
      deleteOne: jest.fn()
    };
    service = new VaultService(vaultModel as any);
  });

  it('listEntries migrates legacy values and returns decrypted entries', async () => {
    const legacy = makeVaultDoc({
      title: ' Legacy title ',
      username: ' alice ',
      uri: ' https://example.com ',
      passwordEnc: 'ignored',
      passwordIv: 'ignored',
      passwordTag: 'ignored',
      notesEnc: '',
      notesIv: '',
      notesTag: ''
    });
    const createdDoc = makeVaultDoc({
      _id: new Types.ObjectId('507f1f77bcf86cd799439015')
    });
    vaultModel.create.mockImplementation(async (payload: AnyObj) => {
      Object.assign(createdDoc, payload);
      return createdDoc;
    });
    const encrypted = await service.createEntry(USER_ID, {
      title: 'Encrypted title',
      username: 'bob',
      uri: 'https://gg-project.fr',
      password: 'Str0ng!Passphrase',
      notes: 'secret note'
    });
    const encryptedDoc = makeVaultDoc({
      _id: new Types.ObjectId(encrypted.id),
      title: '',
      username: '',
      uri: '',
      titleEnc: (vaultModel.create as jest.Mock).mock.calls[0][0].titleEnc,
      titleIv: (vaultModel.create as jest.Mock).mock.calls[0][0].titleIv,
      titleTag: (vaultModel.create as jest.Mock).mock.calls[0][0].titleTag,
      usernameEnc: (vaultModel.create as jest.Mock).mock.calls[0][0].usernameEnc,
      usernameIv: (vaultModel.create as jest.Mock).mock.calls[0][0].usernameIv,
      usernameTag: (vaultModel.create as jest.Mock).mock.calls[0][0].usernameTag,
      uriEnc: (vaultModel.create as jest.Mock).mock.calls[0][0].uriEnc,
      uriIv: (vaultModel.create as jest.Mock).mock.calls[0][0].uriIv,
      uriTag: (vaultModel.create as jest.Mock).mock.calls[0][0].uriTag,
      passwordEnc: (vaultModel.create as jest.Mock).mock.calls[0][0].passwordEnc,
      passwordIv: (vaultModel.create as jest.Mock).mock.calls[0][0].passwordIv,
      passwordTag: (vaultModel.create as jest.Mock).mock.calls[0][0].passwordTag,
      notesEnc: (vaultModel.create as jest.Mock).mock.calls[0][0].notesEnc,
      notesIv: (vaultModel.create as jest.Mock).mock.calls[0][0].notesIv,
      notesTag: (vaultModel.create as jest.Mock).mock.calls[0][0].notesTag
    });

    vaultModel.find
      .mockReturnValueOnce({
        sort: jest.fn().mockResolvedValue([legacy, encryptedDoc])
      });

    const result = await service.listEntries(USER_ID);

    expect(legacy.save).toHaveBeenCalled();
    expect(result).toEqual([
      expect.objectContaining({
        title: 'Legacy title',
        username: 'alice',
        uri: 'https://example.com',
        notes: ''
      }),
      expect.objectContaining({
        title: 'Encrypted title',
        username: 'bob',
        uri: 'https://gg-project.fr',
        notes: 'secret note'
      })
    ]);
  });

  it('createEntry validates required fields and returns a serialized entry', async () => {
    await expect(
      service.createEntry(USER_ID, { title: '   ', password: 'x' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.createEntry(USER_ID, { title: 'Title', password: '' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    const createdDoc = makeVaultDoc({
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-02T00:00:00.000Z')
    });
    vaultModel.create.mockImplementation(async (payload: AnyObj) => {
      Object.assign(createdDoc, payload);
      return createdDoc;
    });

    const result = await service.createEntry(USER_ID, {
      title: '  Main account  ',
      username: '  alice  ',
      uri: '  https://example.com/login  ',
      password: 'Str0ng!Passphrase',
      notes: '  note  '
    });

    expect(vaultModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: expect.any(Types.ObjectId),
        title: '',
        username: '',
        uri: ''
      })
    );
    expect(result).toEqual(
      expect.objectContaining({
        title: 'Main account',
        username: 'alice',
        uri: 'https://example.com/login',
        notes: 'note',
        hasPassword: true,
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-02T00:00:00.000Z'
      })
    );
  });

  it('updateEntry validates ownership and updates encrypted fields', async () => {
    const entry = makeVaultDoc();
    vaultModel.findOne.mockResolvedValue(entry);

    await expect(
      service.updateEntry(USER_ID, ENTRY_ID, { title: '   ' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.updateEntry(USER_ID, ENTRY_ID, { password: '' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    const updated = await service.updateEntry(USER_ID, ENTRY_ID, {
      title: ' Updated ',
      username: ' alice ',
      uri: ' https://example.com/app ',
      password: 'NewStr0ng!Pass',
      notes: '  changed note '
    });

    expect(entry.save).toHaveBeenCalled();
    expect(updated).toEqual(
      expect.objectContaining({
        title: 'Updated',
        username: 'alice',
        uri: 'https://example.com/app',
        notes: 'changed note'
      })
    );
  });

  it('updateEntry and deleteEntry throw when the entry does not exist', async () => {
    vaultModel.findOne.mockResolvedValue(null);
    vaultModel.deleteOne.mockResolvedValue({ deletedCount: 0 });

    await expect(service.updateEntry(USER_ID, ENTRY_ID, {} as any)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.deleteEntry(USER_ID, ENTRY_ID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deleteEntry resolves when a matching entry is deleted', async () => {
    vaultModel.deleteOne.mockResolvedValue({ deletedCount: 1 });

    await expect(service.deleteEntry(USER_ID, ENTRY_ID)).resolves.toBeUndefined();

    expect(vaultModel.deleteOne).toHaveBeenCalledWith({
      _id: expect.any(Types.ObjectId),
      userId: expect.any(Types.ObjectId)
    });
  });

  it('getEntrySecret returns the decrypted password and rejects missing entries', async () => {
    const createdDoc = makeVaultDoc();
    vaultModel.create.mockImplementation(async (payload: AnyObj) => {
      Object.assign(createdDoc, payload);
      return createdDoc;
    });
    await service.createEntry(USER_ID, {
      title: 'Mail',
      password: 'Sup3r$ecret'
    });

    vaultModel.findOne
      .mockReturnValueOnce({
        lean: jest.fn().mockResolvedValue(createdDoc.toObject())
      })
      .mockReturnValueOnce({
        lean: jest.fn().mockResolvedValue(null)
      });

    await expect(service.getEntrySecret(USER_ID, ENTRY_ID)).resolves.toEqual({
      id: ENTRY_ID,
      password: 'Sup3r$ecret'
    });
    await expect(service.getEntrySecret(USER_ID, ENTRY_ID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('prevents cross-user access to vault entry secrets, updates and deletions', async () => {
    vaultModel.findOne
      .mockResolvedValueOnce(null)
      .mockReturnValueOnce({
        lean: jest.fn().mockResolvedValue(null)
      });
    vaultModel.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });

    await expect(service.updateEntry(OTHER_USER_ID, ENTRY_ID, { title: 'Hacked' } as any)).rejects.toBeInstanceOf(
      NotFoundException
    );
    await expect(service.getEntrySecret(OTHER_USER_ID, ENTRY_ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.deleteEntry(OTHER_USER_ID, ENTRY_ID)).rejects.toBeInstanceOf(NotFoundException);

    expect(vaultModel.findOne).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        _id: expect.any(Types.ObjectId),
        userId: new Types.ObjectId(OTHER_USER_ID)
      })
    );
    expect(vaultModel.findOne).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        _id: expect.any(Types.ObjectId),
        userId: new Types.ObjectId(OTHER_USER_ID)
      })
    );
    expect(vaultModel.deleteOne).toHaveBeenCalledWith({
      _id: expect.any(Types.ObjectId),
      userId: new Types.ObjectId(OTHER_USER_ID)
    });
  });

  it('getPasswordChecks scores passwords, detects reuse and marks undecryptable entries unavailable', async () => {
    const first = makeVaultDoc();
    const second = makeVaultDoc({ _id: new Types.ObjectId('507f1f77bcf86cd799439013') });
    const broken = makeVaultDoc({
      _id: new Types.ObjectId('507f1f77bcf86cd799439014'),
      passwordEnc: 'broken',
      passwordIv: 'broken',
      passwordTag: 'broken'
    });

    vaultModel.create.mockImplementationOnce(async (payload: AnyObj) => {
      Object.assign(first, payload);
      return first;
    });
    await service.createEntry(USER_ID, {
      title: 'First',
      password: 'ReuseMe123!'
    });

    vaultModel.create.mockImplementationOnce(async (payload: AnyObj) => {
      Object.assign(second, payload);
      return second;
    });
    await service.createEntry(USER_ID, {
      title: 'Second',
      password: 'ReuseMe123!'
    });

    vaultModel.find.mockReturnValueOnce({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([first.toObject(), second.toObject(), broken.toObject()])
      })
    });

    const result = await service.getPasswordChecks(USER_ID);

    expect(result.items).toEqual([
      expect.objectContaining({
        entryId: ENTRY_ID,
        available: true,
        reused: 1
      }),
      expect.objectContaining({
        entryId: '507f1f77bcf86cd799439013',
        available: true,
        reused: 1
      }),
      {
        entryId: '507f1f77bcf86cd799439014',
        available: false,
        score: 0,
        level: 'unknown',
        reused: 0
      }
    ]);
    expect(typeof result.generatedAt).toBe('string');
  });

  it('runs module migration hooks and migrates cursor entries', async () => {
    const migrationSpy = jest.spyOn(service as any, 'migrateAllLegacyEntries').mockRejectedValueOnce(new Error('ignored'));
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(migrationSpy).toHaveBeenCalled();
    migrationSpy.mockRestore();

    const legacy = makeVaultDoc({
      title: ' Legacy ',
      username: ' alice ',
      uri: ' https://example.com '
    });
    const modern = makeVaultDoc({
      title: '',
      username: '',
      uri: ''
    });
    vaultModel.find.mockReturnValue({
      cursor: () =>
        (async function* () {
          yield legacy;
          yield modern;
        })()
    });

    await (service as any).migrateAllLegacyEntries();

    expect(vaultModel.find).toHaveBeenCalledWith({
      $or: [
        { title: { $ne: '' } },
        { username: { $ne: '' } },
        { uri: { $ne: '' } },
        { titleEnc: { $exists: false } },
        { titleIv: { $exists: false } },
        { titleTag: { $exists: false } }
      ]
    });
    expect(legacy.save).toHaveBeenCalled();
    expect(modern.save).toHaveBeenCalled();
  });

  it('covers vault helper edge cases for optional encryption, trimming and password levels', () => {
    expect((service as any).cleanText('x'.repeat(200), 160)).toHaveLength(160);
    expect(service.decryptStoredOptionalValue('broken', 'broken', 'broken')).toBe('');

    expect((service as any).scorePassword('')).toBe(0);
    expect((service as any).levelFromScore(1)).toBe('weak');
    expect((service as any).levelFromScore(2)).toBe('medium');
    expect((service as any).levelFromScore(3)).toBe('strong');
    expect((service as any).levelFromScore(4)).toBe('very-strong');

    expect((service as any).scorePassword('abcdefghij')).toBe(1);
    expect((service as any).scorePassword('Abcdefghij12')).toBe(2);
    expect((service as any).scorePassword('Abcdefghij123!')).toBe(3);
    expect((service as any).scorePassword('Abcdefghij12!xxxxxxxx')).toBe(4);
  });

  it('decrypt helpers and invalid ids surface expected failures', () => {
    expect(service.decryptStoredOptionalValue('', '', '')).toBe('');
    expect(() => service.decryptStoredValue('broken', 'broken', 'broken')).toThrow();
    expect(() => service['toObjectId']('not-an-id')).toThrow(BadRequestException);
  });
});
