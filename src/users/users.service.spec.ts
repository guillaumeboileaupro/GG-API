import { ConflictException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { UsersService } from './users.service';

type AnyObj = Record<string, any>;

const makeUser = (overrides: AnyObj = {}) => ({
  _id: overrides._id ?? new Types.ObjectId('507f1f77bcf86cd799439011'),
  email: overrides.email ?? 'user@example.com',
  passwordHash: overrides.passwordHash ?? 'hashed',
  displayName: overrides.displayName ?? 'Test User',
  firstName: overrides.firstName,
  lastName: overrides.lastName,
  phone: overrides.phone,
  role: overrides.role ?? 'user',
  username: overrides.username,
  bio: overrides.bio,
  avatarUrl: overrides.avatarUrl,
  avatarAssetId: overrides.avatarAssetId,
  isActive: overrides.isActive ?? true,
  mfaEnabled: overrides.mfaEnabled ?? false,
  featureFlags: overrides.featureFlags ?? { drive: false, notes: true },
  lastLoginAt: overrides.lastLoginAt,
  createdAt: overrides.createdAt,
  updatedAt: overrides.updatedAt,
  save: jest.fn().mockResolvedValue(undefined)
});

describe('UsersService', () => {
  let service: UsersService;
  let userModel: AnyObj;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    userModel = jest.fn().mockImplementation((payload: AnyObj) => ({
      ...payload,
      _id: new Types.ObjectId('507f1f77bcf86cd799439099'),
      save: jest.fn().mockResolvedValue({ ...payload, _id: new Types.ObjectId('507f1f77bcf86cd799439099') })
    }));
    userModel.findOne = jest.fn();
    userModel.findById = jest.fn();
    userModel.updateOne = jest.fn();

    service = new UsersService(userModel as any);
    fetchSpy = jest.spyOn(global as any, 'fetch');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('buildPublicProfileLinks prefers username-based links', () => {
    const links = service.buildPublicProfileLinks(makeUser({ username: 'Ada-Lovelace' }) as any);

    expect(links).toEqual({
      github: 'https://github.com/Ada-Lovelace',
      linkedin: 'https://www.linkedin.com/in/ada-lovelace',
      researchGate: 'https://www.researchgate.net/profile/ada-lovelace'
    });
  });

  it('buildPublicProfileLinks falls back to first and last name slugs', () => {
    const links = service.buildPublicProfileLinks(
      makeUser({ displayName: 'Ignored', firstName: 'Ada', lastName: 'Lovelace' }) as any
    );

    expect(links).toEqual({
      linkedin: 'https://www.linkedin.com/in/ada-lovelace',
      researchGate: 'https://www.researchgate.net/profile/ada-lovelace'
    });
  });

  it('buildPublicProfileLinks falls back to the display name when name parts are absent', () => {
    const links = service.buildPublicProfileLinks(
      makeUser({ username: undefined, firstName: undefined, lastName: undefined, displayName: 'Ada Lovelace' }) as any
    );

    expect(links).toEqual({
      linkedin: 'https://www.linkedin.com/in/ada-lovelace',
      researchGate: 'https://www.researchgate.net/profile/ada-lovelace'
    });
  });

  it('buildPublicProfileLinks returns no links when username and names are blank', () => {
    const links = service.buildPublicProfileLinks(
      makeUser({ username: '   ', displayName: '   ', firstName: ' ', lastName: ' ' }) as any
    );

    expect(links).toEqual({});
  });

  it('resolvePublicProfileLinks reports provider reachability and network failures', async () => {
    const user = makeUser({ username: 'ada' });
    fetchSpy
      .mockResolvedValueOnce({ ok: true, status: 200 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 404 } as Response)
      .mockRejectedValueOnce(new Error('network'));

    const result = await service.resolvePublicProfileLinks(user as any);

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(result.links.github).toBe('https://github.com/ada');
    expect(result.reachability.github).toEqual({
      url: 'https://github.com/ada',
      reachable: true,
      status: 200
    });
    expect(result.reachability.linkedin).toEqual({
      url: 'https://www.linkedin.com/in/ada',
      reachable: false,
      status: 404
    });
    expect(result.reachability.researchGate).toEqual({
      url: 'https://www.researchgate.net/profile/ada',
      reachable: null
    });
  });

  it('resolvePublicProfileLinks skips fetch calls when no public link can be built', async () => {
    const user = makeUser({ username: '   ', displayName: '   ', firstName: ' ', lastName: ' ' });

    const result = await service.resolvePublicProfileLinks(user as any);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toEqual({
      links: {},
      reachability: {}
    });
  });

  it('create normalizes defaults before saving', async () => {
    const created = await service.create({
      email: 'user@example.com',
      passwordHash: 'hash',
      displayName: 'User',
      featureFlags: { drive: false }
    });

    expect(userModel).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'user@example.com',
        role: 'user',
        isActive: true,
        featureFlags: expect.objectContaining({
          drive: false,
          files: true,
          notes: true
        })
      })
    );
    expect(created._id.toString()).toBe('507f1f77bcf86cd799439099');
  });

  it('findByEmail lowercases the lookup', async () => {
    userModel.findOne.mockReturnValue({ exec: () => Promise.resolve('user-doc') });

    await expect(service.findByEmail('USER@EXAMPLE.COM')).resolves.toBe('user-doc');
    expect(userModel.findOne).toHaveBeenCalledWith({ email: 'user@example.com' });
  });

  it('findById throws when the user does not exist', async () => {
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(null) });

    await expect(service.findById('507f1f77bcf86cd799439011')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('findById returns the resolved user document when present', async () => {
    const user = makeUser();
    userModel.findById.mockReturnValue({ exec: () => Promise.resolve(user) });

    await expect(service.findById('507f1f77bcf86cd799439011')).resolves.toBe(user);
  });

  it('updateProfile persists editable fields and normalizes blank username', async () => {
    const user = makeUser({ username: 'old-name' });
    user.save = jest.fn().mockResolvedValue(user);
    jest.spyOn(service, 'findById').mockResolvedValue(user as any);

    const result = await service.updateProfile('507f1f77bcf86cd799439011', {
      displayName: 'New Name',
      avatarUrl: 'https://cdn/avatar.png',
      bio: 'Bio',
      avatarAssetId: 'asset-1',
      firstName: 'Ada',
      username: '   '
    });

    expect(user.save).toHaveBeenCalled();
    expect(user.username).toBeUndefined();
    expect(result.displayName).toBe('New Name');
    expect((result as any).avatarAssetId).toBe('asset-1');
    expect(result.publicProfileLinks).toEqual({
      linkedin: 'https://www.linkedin.com/in/ada',
      researchGate: 'https://www.researchgate.net/profile/ada'
    });
  });

  it('updateProfile rejects a username already used by another user', async () => {
    const user = makeUser({ username: 'current' });
    jest.spyOn(service, 'findById').mockResolvedValue(user as any);
    userModel.findOne.mockReturnValue({ exec: () => Promise.resolve(makeUser({ username: 'taken' })) });

    await expect(
      service.updateProfile('507f1f77bcf86cd799439011', { username: 'taken' })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('updateProfile does not recheck uniqueness when the username is unchanged', async () => {
    const user = makeUser({ username: 'current' });
    user.save = jest.fn().mockResolvedValue(user);
    jest.spyOn(service, 'findById').mockResolvedValue(user as any);

    const result = await service.updateProfile('507f1f77bcf86cd799439011', {
      username: 'current',
      displayName: 'Same user'
    });

    expect(userModel.findOne).not.toHaveBeenCalled();
    expect(result.displayName).toBe('Same user');
  });

  it('toUserDto maps public fields and normalizes feature flags', () => {
    const user = makeUser({
      username: 'Ada',
      firstName: 'Ada',
      mfaEnabled: true,
      lastLoginAt: new Date('2024-01-02T03:04:05.000Z'),
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-03T00:00:00.000Z'),
      featureFlags: { drive: false }
    });

    const dto = service.toUserDto(user as any);

    expect(dto).toEqual(
      expect.objectContaining({
        id: '507f1f77bcf86cd799439011',
        email: 'user@example.com',
        username: 'Ada',
        mfaEnabled: true,
        lastLoginAt: '2024-01-02T03:04:05.000Z',
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-03T00:00:00.000Z',
        publicProfileLinks: {
          github: 'https://github.com/Ada',
          linkedin: 'https://www.linkedin.com/in/ada',
          researchGate: 'https://www.researchgate.net/profile/ada'
        },
        featureFlags: expect.objectContaining({
          drive: false,
          files: true,
          monitoring: true
        })
      })
    );
  });

  it('toMeDto wraps the mapped user dto', () => {
    const user = makeUser();

    expect(service.toMeDto(user as any)).toEqual({
      user: expect.objectContaining({
        id: '507f1f77bcf86cd799439011',
        email: 'user@example.com'
      })
    });
  });

  it('toUserDto keeps optional dates absent and rebuilds default feature flags when source fields are missing', () => {
    const user = makeUser({
      username: undefined,
      firstName: undefined,
      lastName: undefined,
      lastLoginAt: undefined,
      createdAt: undefined,
      updatedAt: undefined
    });
    delete user.featureFlags;

    const dto = service.toUserDto(user as any);

    expect(dto.publicProfileLinks).toEqual({
      linkedin: 'https://www.linkedin.com/in/test-user',
      researchGate: 'https://www.researchgate.net/profile/test-user'
    });
    expect(dto.lastLoginAt).toBeUndefined();
    expect(dto.createdAt).toBeUndefined();
    expect(dto.updatedAt).toBeUndefined();
    expect(dto.featureFlags).toEqual(
      expect.objectContaining({
        drive: true,
        files: true,
        monitoring: true
      })
    );
  });

  it('updatePasswordHash, updateLastLogin and clearPasswordReset issue the expected mongo updates', async () => {
    userModel.updateOne.mockReturnValue({ exec: () => Promise.resolve(undefined) });
    const loginDate = new Date('2024-06-01T12:00:00.000Z');

    await service.updatePasswordHash('507f1f77bcf86cd799439011', 'new-hash');
    await service.updateLastLogin('507f1f77bcf86cd799439011', loginDate);
    await service.clearPasswordReset('507f1f77bcf86cd799439011');

    expect(userModel.updateOne).toHaveBeenNthCalledWith(
      1,
      { _id: new Types.ObjectId('507f1f77bcf86cd799439011') },
      { passwordHash: 'new-hash' }
    );
    expect(userModel.updateOne).toHaveBeenNthCalledWith(
      2,
      { _id: new Types.ObjectId('507f1f77bcf86cd799439011') },
      { lastLoginAt: loginDate }
    );
    expect(userModel.updateOne).toHaveBeenNthCalledWith(
      3,
      { _id: new Types.ObjectId('507f1f77bcf86cd799439011') },
      {
        $unset: {
          resetTokenHash: '',
          resetTokenExpiresAt: '',
          resetCodeHash: '',
          resetCodeExpiresAt: ''
        }
      }
    );
  });

  it('findByResetTokenHash forwards the hash lookup', async () => {
    userModel.findOne.mockReturnValue({ exec: () => Promise.resolve('user-doc') });

    await expect(service.findByResetTokenHash('hash')).resolves.toBe('user-doc');
    expect(userModel.findOne).toHaveBeenCalledWith({ resetTokenHash: 'hash' });
  });

  it('updateLastLogin uses the current date when none is provided', async () => {
    userModel.updateOne.mockReturnValue({ exec: () => Promise.resolve(undefined) });

    await service.updateLastLogin('507f1f77bcf86cd799439011');

    expect(userModel.updateOne).toHaveBeenCalledWith(
      { _id: expect.any(Types.ObjectId) },
      { lastLoginAt: expect.any(Date) }
    );
  });

  it('covers private slug and name resolution fallbacks directly', () => {
    expect((service as any).toSlug(undefined)).toBe('');
    expect(
      (service as any).resolveNameParts(
        makeUser({
          firstName: '   ',
          lastName: undefined,
          displayName: ' Ada Lovelace '
        }) as any
      )
    ).toEqual({
      first: '',
      last: '',
      full: 'Ada Lovelace'
    });
  });
});
