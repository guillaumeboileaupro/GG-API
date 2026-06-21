import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { ResetPasswordDto } from './dto/auth-request.dto';
import { appConfig } from '../common/config';
import { verifyTotpCode } from './mfa.util';

jest.mock('bcryptjs', () => ({
  compare: jest.fn(),
  hash: jest.fn()
}));

jest.mock('./mfa.util', () => {
  const actual = jest.requireActual('./mfa.util');
  return {
    ...actual,
    verifyTotpCode: jest.fn(),
    generateTotpSecret: jest.fn(() => 'SECRET123'),
    buildOtpAuthUrl: jest.fn(() => 'otpauth://demo')
  };
});

type AnyObj = Record<string, any>;

const makeUser = (overrides: AnyObj = {}) => ({
  _id: { toString: () => overrides.id ?? 'user-1' },
  email: overrides.email ?? 'user@example.com',
  passwordHash: overrides.passwordHash ?? 'hashed',
  role: overrides.role ?? 'user',
  isActive: overrides.isActive ?? true,
  mfaEnabled: overrides.mfaEnabled ?? false,
  mfaSecretEnc: overrides.mfaSecretEnc,
  mfaSecretIv: overrides.mfaSecretIv,
  mfaSecretTag: overrides.mfaSecretTag,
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
  let securityEvents: AnyObj;
  let vaultwardenBridge: AnyObj;
  const originalRequireAdminMfa = appConfig.requireAdminMfa;
  const originalResetDebugReturnCode = appConfig.resetDebugReturnCode;
  const originalSmtpHost = appConfig.smtpHost;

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

    securityEvents = {
      appendWithSpikeAlert: jest.fn(),
      append: jest.fn()
    };

    vaultwardenBridge = {
      autoProvisionUser: jest.fn()
    };

    service = new AuthService(
      usersService as unknown as UsersService,
      jwtService as JwtService,
      refreshModel as any,
      sessionModel as any,
      stateStore as any,
      securityEvents as any,
      vaultwardenBridge as any
    );
    (verifyTotpCode as jest.Mock).mockReturnValue(true);
    appConfig.requireAdminMfa = originalRequireAdminMfa;
    appConfig.resetDebugReturnCode = originalResetDebugReturnCode;
    appConfig.smtpHost = originalSmtpHost;
  });

  afterEach(() => {
    jest.clearAllMocks();
    appConfig.requireAdminMfa = originalRequireAdminMfa;
    appConfig.resetDebugReturnCode = originalResetDebugReturnCode;
    appConfig.smtpHost = originalSmtpHost;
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

  it('login blocks disabled accounts', async () => {
    const existing = makeUser({ isActive: false });
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);

    await expect(service.login({ email: existing.email, password: 'secret' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(securityEvents.append).toHaveBeenCalled();
  });

  it('login blocks admin without mfa when required', async () => {
    appConfig.requireAdminMfa = true;
    const existing = makeUser({ role: 'admin', mfaEnabled: false });
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);

    await expect(service.login({ email: existing.email, password: 'secret' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(securityEvents.append).toHaveBeenCalled();
  });

  it('login requires otp when mfa is enabled', async () => {
    const existing = makeUser({
      mfaEnabled: true,
      mfaSecretEnc: 'enc',
      mfaSecretIv: 'iv',
      mfaSecretTag: 'tag'
    });
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    await expect(service.login({ email: existing.email, password: 'secret' })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('setupMfa stores a pending secret and returns setup metadata', async () => {
    const existing = makeUser();
    (usersService.findById as jest.Mock).mockResolvedValue(existing);

    const result = await service.setupMfa('user-1');

    expect(stateStore.setJson).toHaveBeenCalledWith('auth:mfa:setup:user-1', { secret: 'SECRET123' }, 600000);
    expect(result).toEqual({
      secret: 'SECRET123',
      otpauthUrl: 'otpauth://demo',
      expiresInSeconds: 600
    });
  });

  it('enableMfa rejects expired setup or invalid code', async () => {
    (stateStore.consumeJson as jest.Mock).mockResolvedValueOnce(null).mockResolvedValueOnce({ secret: 'SECRET123' });
    (verifyTotpCode as jest.Mock).mockReturnValue(false);

    await expect(service.enableMfa('user-1', '123456')).rejects.toThrow('MFA setup expired, restart setup');
    await expect(service.enableMfa('user-1', '123456')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('enableMfa persists encrypted secret when code is valid', async () => {
    const existing = makeUser();
    (stateStore.consumeJson as jest.Mock).mockResolvedValue({ secret: 'SECRET123' });
    (usersService.findById as jest.Mock).mockResolvedValue(existing);
    (verifyTotpCode as jest.Mock).mockReturnValue(true);

    const result = await service.enableMfa('user-1', '123456');

    expect(existing.save).toHaveBeenCalled();
    expect(existing.mfaEnabled).toBe(true);
    expect(existing.mfaSecretEnc).toBeTruthy();
    expect(existing.mfaSecretIv).toBeTruthy();
    expect(existing.mfaSecretTag).toBeTruthy();
    expect(result).toEqual({ ok: true });
  });

  it('disableMfa returns ok when already disabled and rejects invalid password', async () => {
    const disabledUser = makeUser({ mfaEnabled: false });
    const enabledUser = makeUser({
      mfaEnabled: true,
      mfaSecretEnc: 'enc',
      mfaSecretIv: 'iv',
      mfaSecretTag: 'tag'
    });
    (usersService.findById as jest.Mock).mockResolvedValueOnce(disabledUser).mockResolvedValueOnce(enabledUser);
    (bcrypt.compare as jest.Mock).mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await expect(service.disableMfa('user-1', { password: 'secret', code: '123456' })).resolves.toEqual({ ok: true });
    await expect(service.disableMfa('user-1', { password: 'bad', code: '123456' })).rejects.toBeInstanceOf(UnauthorizedException);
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

  it('refresh revokes all sessions when token reuse is detected', async () => {
    const unmatched = { tokenHash: 'hash-a', expiresAt: new Date(Date.now() + 60_000), save: jest.fn() };
    const user = makeUser();
    (refreshModel.find as jest.Mock).mockReturnValue({ exec: () => Promise.resolve([unmatched]) });
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    (refreshModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });
    (sessionModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });
    (usersService.findById as jest.Mock).mockResolvedValue(user);

    await expect(service.refresh('507f1f77bcf86cd799439011', 'refresh-token')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(refreshModel.updateMany).toHaveBeenCalled();
    expect(sessionModel.updateMany).toHaveBeenCalled();
    expect(securityEvents.append).toHaveBeenCalled();
  });

  it('refresh rejects expired refresh tokens', async () => {
    const matched = { tokenHash: 'hash', expiresAt: new Date(Date.now() - 60_000), save: jest.fn() };
    (refreshModel.find as jest.Mock).mockReturnValue({ exec: () => Promise.resolve([matched]) });
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    await expect(service.refresh('507f1f77bcf86cd799439011', 'refresh-token')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(matched.save).toHaveBeenCalled();
    expect(securityEvents.append).toHaveBeenCalled();
  });

  it('logout without refresh token revokes all sessions', async () => {
    (refreshModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });
    (sessionModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });

    await expect(service.logout('507f1f77bcf86cd799439011')).resolves.toEqual({ ok: true });
    expect(refreshModel.updateMany).toHaveBeenCalled();
    expect(sessionModel.updateMany).toHaveBeenCalled();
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

  it('requestPasswordReset returns ok for unknown users', async () => {
    (usersService.findByEmail as jest.Mock).mockResolvedValue(null);

    await expect(service.requestPasswordReset('missing@example.com', 'both')).resolves.toEqual({ ok: true });
  });

  it('requestPasswordReset stores token and code and returns debug values when enabled', async () => {
    const user = makeUser();
    appConfig.resetDebugReturnCode = true;
    appConfig.smtpHost = '';
    (usersService.findByEmail as jest.Mock).mockResolvedValue(user);

    const result = (await service.requestPasswordReset('user@example.com', 'both')) as {
      ok: true;
      expiresInMinutes: number;
      code?: string;
      resetUrl?: string;
    };

    expect(user.save).toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.code).toMatch(/^\d{6}$/);
    expect(result.resetUrl).toContain('?token=');
  });

  it('resetPassword validates code-based flow', async () => {
    const user = makeUser({
      resetCodeHash: 'bad-hash',
      resetCodeExpiresAt: new Date(Date.now() + 60_000)
    });
    (usersService.findByEmail as jest.Mock).mockResolvedValue(user);

    await expect(
      service.resetPassword({
        email: 'user@example.com',
        code: '123456',
        newPassword: 'NewPass123!'
      } as ResetPasswordDto)
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
