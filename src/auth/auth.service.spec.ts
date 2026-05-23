import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { ResetPasswordDto } from './dto/auth-request.dto';

jest.mock('bcryptjs', () => ({
  compare: jest.fn(),
  hash: jest.fn()
}));

type AnyObj = Record<string, any>;

const makeUser = (overrides: AnyObj = {}) => ({
  _id: { toString: () => overrides.id ?? 'user-1' },
  email: overrides.email ?? 'user@example.com',
  passwordHash: overrides.passwordHash ?? 'hashed',
  role: overrides.role ?? 'user',
  resetTokenHash: overrides.resetTokenHash,
  resetTokenExpiresAt: overrides.resetTokenExpiresAt,
  resetCodeHash: overrides.resetCodeHash,
  resetCodeExpiresAt: overrides.resetCodeExpiresAt,
  save: jest.fn().mockResolvedValue(undefined)
});

describe('AuthService', () => {
  let service: AuthService;
  let usersService: AnyObj;
  let jwtService: AnyObj;
  let refreshModel: AnyObj;
  let sessionModel: AnyObj;
  let stateStore: AnyObj;

  beforeEach(() => {
    usersService = {
      findByEmail: jest.fn(),
      create: jest.fn(),
      updateLastLogin: jest.fn(),
      findById: jest.fn(),
      toUserDto: jest.fn().mockImplementation((u: AnyObj) => ({ id: u._id.toString(), email: u.email })),
      toMeDto: jest.fn().mockImplementation((u: AnyObj) => ({ id: u._id.toString(), email: u.email })),
      findByResetTokenHash: jest.fn(),
      updatePasswordHash: jest.fn(),
      clearPasswordReset: jest.fn()
    };

    jwtService = {
      sign: jest.fn()
    };

    refreshModel = {
      create: jest.fn(),
      find: jest.fn(),
      updateMany: jest.fn()
    };

    sessionModel = {
      create: jest.fn(),
      updateMany: jest.fn()
    };

    stateStore = {
      setJson: jest.fn(),
      getJson: jest.fn(),
      consumeJson: jest.fn()
    };

    service = new AuthService(
      usersService as unknown as UsersService,
      jwtService as JwtService,
      refreshModel as any,
      sessionModel as any,
      stateStore as any
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('register creates pending user and blocks login until admin approval', async () => {
    (usersService.findByEmail as jest.Mock).mockResolvedValue(null);
    const user = makeUser({ id: 'new-user' });
    (usersService.create as jest.Mock).mockResolvedValue(user);
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-new');

    await expect(
      service.register({
        email: 'new@example.com',
        password: 'secret',
        displayName: 'New'
      })
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(usersService.create).toHaveBeenCalled();
    expect(refreshModel.create).not.toHaveBeenCalled();
    expect(sessionModel.create).not.toHaveBeenCalled();
  });

  it('register returns session for existing user with correct password', async () => {
    const existing = makeUser();
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    (jwtService.sign as jest.Mock).mockReturnValueOnce('access').mockReturnValueOnce('refresh');
    (refreshModel.create as jest.Mock).mockResolvedValue(undefined);
    (sessionModel.create as jest.Mock).mockResolvedValue(undefined);

    const result = await service.register({
      email: existing.email,
      password: 'secret',
      displayName: 'Ignored'
    });

    expect(result.token.accessToken).toBe('access');
    expect(usersService.create).not.toHaveBeenCalled();
  });

  it('register throws Conflict when email exists but password mismatches', async () => {
    const existing = makeUser();
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);

    await expect(
      service.register({ email: existing.email, password: 'bad', displayName: 'x' })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('login throws Unauthorized on invalid credentials', async () => {
    (usersService.findByEmail as jest.Mock).mockResolvedValue(null);
    await expect(service.login({ email: 'nope', password: 'x' })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('login throws Unauthorized when stored password hash is missing', async () => {
    const existing = makeUser({ passwordHash: '' });
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);

    await expect(service.login({ email: existing.email, password: 'secret' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(bcrypt.compare).not.toHaveBeenCalled();
  });

  it('refresh throws Unauthorized when no stored tokens', async () => {
    (refreshModel.find as jest.Mock).mockReturnValue({ exec: () => Promise.resolve([]) });
    await expect(service.refresh('507f1f77bcf86cd799439011', 'refresh-token')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refresh throws Unauthorized when user id is invalid', async () => {
    await expect(service.refresh('not-an-object-id', 'refresh-token')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(refreshModel.find).not.toHaveBeenCalled();
  });

  it('refresh rotates token and returns new session', async () => {
    const matched = { tokenHash: 'hash', expiresAt: new Date(Date.now() + 60_000), save: jest.fn() };
    (refreshModel.find as jest.Mock).mockReturnValue({ exec: () => Promise.resolve([matched]) });
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    const user = makeUser();
    (usersService.findById as jest.Mock).mockResolvedValue(user);
    (jwtService.sign as jest.Mock).mockReturnValueOnce('access').mockReturnValueOnce('refresh');
    (refreshModel.create as jest.Mock).mockResolvedValue(undefined);
    (sessionModel.create as jest.Mock).mockResolvedValue(undefined);
    (sessionModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });

    const result = await service.refresh('507f1f77bcf86cd799439011', 'refresh-token');

    expect(matched.save).toHaveBeenCalled();
    expect(result.token.accessToken).toBe('access');
  });

  it('resetPassword with token updates password and revokes tokens', async () => {
    const user = makeUser({
      resetTokenHash: 'hash',
      resetTokenExpiresAt: new Date(Date.now() + 60_000)
    });
    (usersService.findByResetTokenHash as jest.Mock).mockResolvedValue(user);
    (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
    (refreshModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });

    const result = await service.resetPassword({
      token: 'token',
      newPassword: 'newPass123'
    } as ResetPasswordDto);

    expect(usersService.updatePasswordHash).toHaveBeenCalled();
    expect(usersService.clearPasswordReset).toHaveBeenCalled();
    expect(result).toEqual({ ok: true });
  });
});
