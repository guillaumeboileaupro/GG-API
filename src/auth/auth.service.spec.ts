import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import * as nodemailer from 'nodemailer';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { ResetPasswordDto } from './dto/auth-request.dto';
import { appConfig } from '../common/config';
import { verifyTotpCode } from './mfa.util';

jest.mock('bcryptjs', () => ({
  compare: jest.fn(),
  hash: jest.fn()
}));

jest.mock('nodemailer', () => ({
  createTransport: jest.fn()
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
  const originalSmtpPort = appConfig.smtpPort;
  const originalSmtpSecure = appConfig.smtpSecure;
  const originalSmtpUser = appConfig.smtpUser;
  const originalSmtpPass = appConfig.smtpPass;
  const originalSmtpFrom = appConfig.smtpFrom;
  const originalBootstrapAdminEnabled = appConfig.bootstrapAdminEnabled;
  const originalBootstrapAdminEmail = appConfig.bootstrapAdminEmail;
  const originalBootstrapAdminPassword = appConfig.bootstrapAdminPassword;
  const originalBootstrapAdminDisplayName = appConfig.bootstrapAdminDisplayName;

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
    appConfig.smtpPort = originalSmtpPort;
    appConfig.smtpSecure = originalSmtpSecure;
    appConfig.smtpUser = originalSmtpUser;
    appConfig.smtpPass = originalSmtpPass;
    appConfig.smtpFrom = originalSmtpFrom;
    appConfig.bootstrapAdminEnabled = originalBootstrapAdminEnabled;
    appConfig.bootstrapAdminEmail = originalBootstrapAdminEmail;
    appConfig.bootstrapAdminPassword = originalBootstrapAdminPassword;
    appConfig.bootstrapAdminDisplayName = originalBootstrapAdminDisplayName;
  });

  afterEach(() => {
    jest.clearAllMocks();
    appConfig.requireAdminMfa = originalRequireAdminMfa;
    appConfig.resetDebugReturnCode = originalResetDebugReturnCode;
    appConfig.smtpHost = originalSmtpHost;
    appConfig.smtpPort = originalSmtpPort;
    appConfig.smtpSecure = originalSmtpSecure;
    appConfig.smtpUser = originalSmtpUser;
    appConfig.smtpPass = originalSmtpPass;
    appConfig.smtpFrom = originalSmtpFrom;
    appConfig.bootstrapAdminEnabled = originalBootstrapAdminEnabled;
    appConfig.bootstrapAdminEmail = originalBootstrapAdminEmail;
    appConfig.bootstrapAdminPassword = originalBootstrapAdminPassword;
    appConfig.bootstrapAdminDisplayName = originalBootstrapAdminDisplayName;
  });

  it('onModuleInit creates bootstrap admin when enabled and absent', async () => {
    appConfig.bootstrapAdminEnabled = true;
    appConfig.bootstrapAdminEmail = 'admin@example.com';
    appConfig.bootstrapAdminPassword = 'super-secure-123';
    appConfig.bootstrapAdminDisplayName = 'Bootstrap Admin';
    (usersService.findByEmail as jest.Mock).mockResolvedValueOnce(null).mockResolvedValueOnce(makeUser({ id: 'admin-1', email: 'admin@example.com', role: 'admin' }));
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-admin');

    await service.onModuleInit();

    expect(usersService.create).toHaveBeenCalledWith({
      email: 'admin@example.com',
      passwordHash: 'hashed-admin',
      displayName: 'Bootstrap Admin',
      role: 'admin'
    });
    expect(vaultwardenBridge.autoProvisionUser).toHaveBeenCalledWith('admin-1', 'admin');
  });

  it('onModuleInit handles disabled and invalid bootstrap configuration branches', async () => {
    appConfig.bootstrapAdminEnabled = false;
    await expect(service.onModuleInit()).resolves.toBeUndefined();

    appConfig.bootstrapAdminEnabled = true;
    appConfig.bootstrapAdminEmail = '   ';
    appConfig.bootstrapAdminPassword = 'super-secure-123';
    await expect(service.onModuleInit()).rejects.toThrow('ADMIN_EMAIL and ADMIN_PASSWORD');

    appConfig.bootstrapAdminEmail = 'admin@example.com';
    appConfig.bootstrapAdminPassword = 'short';
    await expect(service.onModuleInit()).rejects.toThrow('ADMIN_PASSWORD must be at least 12 characters');

    appConfig.bootstrapAdminPassword = 'super-secure-123';
    (usersService.findByEmail as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    await expect(service.onModuleInit()).resolves.toBeUndefined();
  });

  it('onModuleInit uses the default display name and logs non-error bootstrap failures', async () => {
    appConfig.bootstrapAdminEnabled = true;
    appConfig.bootstrapAdminEmail = 'admin@example.com';
    appConfig.bootstrapAdminPassword = 'super-secure-123';
    appConfig.bootstrapAdminDisplayName = '';
    (usersService.findByEmail as jest.Mock).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-admin');

    await expect(service.onModuleInit()).resolves.toBeUndefined();

    expect(usersService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        displayName: 'Admin'
      })
    );

    (usersService.findByEmail as jest.Mock).mockRejectedValueOnce('db down as string');
    await expect(service.onModuleInit()).resolves.toBeUndefined();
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

  it('register rejects existing user even with correct password', async () => {
    const existing = makeUser();
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);

    await expect(
      service.register({
        email: existing.email,
        password: 'secret',
        displayName: 'Ignored'
      })
    ).rejects.toBeInstanceOf(ConflictException);

    expect(usersService.create).not.toHaveBeenCalled();
    expect(refreshModel.create).not.toHaveBeenCalled();
    expect(sessionModel.create).not.toHaveBeenCalled();
  });

  it('register throws Conflict when email exists and password mismatches', async () => {
    const existing = makeUser();
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);

    await expect(
      service.register({ email: existing.email, password: 'bad', displayName: 'x' })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('register rejects existing inactive users without issuing a session', async () => {
    const existing = makeUser({ isActive: false });
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);

    await expect(
      service.register({ email: existing.email, password: 'secret', displayName: 'x' })
    ).rejects.toBeInstanceOf(ConflictException);

    expect(refreshModel.create).not.toHaveBeenCalled();
    expect(sessionModel.create).not.toHaveBeenCalled();
  });

  it('register cannot be used to bypass admin MFA requirements', async () => {
    appConfig.requireAdminMfa = true;
    const existing = makeUser({
      email: 'admin@example.com',
      role: 'admin',
      mfaEnabled: false
    });
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);

    await expect(
      service.register({ email: existing.email, password: 'secret', displayName: 'Admin' })
    ).rejects.toBeInstanceOf(ConflictException);

    expect(jwtService.sign).not.toHaveBeenCalled();
    expect(refreshModel.create).not.toHaveBeenCalled();
    expect(sessionModel.create).not.toHaveBeenCalled();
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

  it('login handles invalid MFA codes and auth failures without optional security services', async () => {
    const noSecurityService = new AuthService(
      usersService as unknown as UsersService,
      jwtService as JwtService,
      refreshModel as any,
      sessionModel as any,
      stateStore as any
    );
    const existing = makeUser({ mfaEnabled: true });
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    jest.spyOn(noSecurityService as any, 'resolveMfaSecret').mockReturnValue('SECRET123');
    (verifyTotpCode as jest.Mock).mockReturnValue(false);

    await expect(
      noSecurityService.login({ email: existing.email, password: 'secret', otpCode: '000000' })
    ).rejects.toThrow('Invalid MFA code');

    (usersService.findByEmail as jest.Mock).mockResolvedValue(null);
    await expect(noSecurityService.login({ email: 'bad', password: 'secret' })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('login returns a session and records activity when credentials are valid', async () => {
    const existing = makeUser();
    (usersService.findByEmail as jest.Mock).mockResolvedValue(existing);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    (jwtService.sign as jest.Mock).mockReturnValueOnce('access').mockReturnValueOnce('refresh');
    (refreshModel.create as jest.Mock).mockResolvedValue(undefined);
    (sessionModel.create as jest.Mock).mockResolvedValue(undefined);

    const result = await service.login(
      { email: existing.email, password: 'secret' },
      { ip: '127.0.0.1', userAgent: 'jest', requestId: 'req-1' }
    );

    expect(usersService.updateLastLogin).toHaveBeenCalledWith('user-1');
    expect(vaultwardenBridge.autoProvisionUser).toHaveBeenCalledWith('user-1', 'login');
    expect(sessionModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userAgent: 'jest',
        ip: '127.0.0.1'
      })
    );
    expect(result.token.refreshToken).toBe('refresh');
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

  it('disableMfa rejects invalid otp code and clears secret when valid', async () => {
    const enabledUser = makeUser();
    (usersService.findById as jest.Mock).mockResolvedValue(enabledUser);
    const setup = await service.setupMfa('user-1');
    (stateStore.consumeJson as jest.Mock).mockResolvedValue({ secret: setup.secret });
    await service.enableMfa('user-1', '123456');

    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    (verifyTotpCode as jest.Mock).mockReturnValueOnce(false).mockReturnValueOnce(true);

    await expect(service.disableMfa('user-1', { password: 'secret', code: '000000' })).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.disableMfa('user-1', { password: 'secret', code: '123456' })).resolves.toEqual({ ok: true });
    expect(enabledUser.mfaEnabled).toBe(false);
    expect(enabledUser.mfaSecretEnc).toBeUndefined();
  });

  it('disableMfa rejects missing and invalid stored MFA secrets', async () => {
    const missingSecretUser = makeUser({ mfaEnabled: true });
    const invalidSecretUser = makeUser({
      mfaEnabled: true,
      mfaSecretEnc: 'not-base64',
      mfaSecretIv: 'bad-iv',
      mfaSecretTag: 'bad-tag'
    });
    (usersService.findById as jest.Mock)
      .mockResolvedValueOnce(missingSecretUser)
      .mockResolvedValueOnce(invalidSecretUser);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    await expect(service.disableMfa('user-1', { password: 'secret', code: '123456' })).rejects.toThrow(
      'MFA secret not configured'
    );
    await expect(service.disableMfa('user-1', { password: 'secret', code: '123456' })).rejects.toThrow('Invalid MFA secret');
  });

  it('covers auth defensive helpers and empty decrypted MFA secret', async () => {
    (bcrypt.compare as jest.Mock).mockRejectedValueOnce(new Error('compare failed'));
    await expect((service as any).safePasswordCompare('plain', 'hash')).resolves.toBe(false);

    expect((service as any).safeEmail('')).toBe('unknown');
    expect((service as any).safeEmail('a@example.com')).toBe('a*@example.com');
    expect((service as any).safeIp('bad ip 127.0.0.1<script>')).toBe('bad127.0.0.1c');

    await (service as any).recordAuthFailure('auth.test', 'failed', { ip: 'bad ip', userAgent: 'jest' });
    expect(securityEvents.appendWithSpikeAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        emailMasked: '',
        ip: 'bad'
      }),
      expect.any(Object)
    );

    const emptySecretCipher = (service as any).encryptMfaSecret('');
    expect(() =>
      (service as any).resolveMfaSecret(
        makeUser({
          mfaSecretEnc: emptySecretCipher.enc,
          mfaSecretIv: emptySecretCipher.iv,
          mfaSecretTag: emptySecretCipher.tag
        })
      )
    ).toThrow('MFA secret not configured');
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

  it('refresh handles reuse detection without optional security event service', async () => {
    const noSecurityService = new AuthService(
      usersService as unknown as UsersService,
      jwtService as JwtService,
      refreshModel as any,
      sessionModel as any,
      stateStore as any
    );
    const unmatched = { tokenHash: 'hash-a', expiresAt: new Date(Date.now() + 60_000), save: jest.fn() };
    (refreshModel.find as jest.Mock).mockReturnValue({ exec: () => Promise.resolve([unmatched]) });
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    (refreshModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });
    (sessionModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });

    await expect(noSecurityService.refresh('507f1f77bcf86cd799439011', 'refresh-token')).rejects.toBeInstanceOf(
      UnauthorizedException
    );
  });

  it('refresh rejects expired refresh tokens', async () => {
    const matched = { tokenHash: 'hash', expiresAt: new Date(Date.now() - 60_000), save: jest.fn() };
    (refreshModel.find as jest.Mock).mockReturnValue({ exec: () => Promise.resolve([matched]) });
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    await expect(service.refresh('507f1f77bcf86cd799439011', 'refresh-token')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(matched.save).toHaveBeenCalled();
    expect(securityEvents.append).toHaveBeenCalled();
  });

  it('refresh blocks disabled accounts after token match', async () => {
    const matched = { tokenHash: 'hash', expiresAt: new Date(Date.now() + 60_000), save: jest.fn() };
    (refreshModel.find as jest.Mock).mockReturnValue({ exec: () => Promise.resolve([matched]) });
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    (sessionModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });
    (usersService.findById as jest.Mock).mockResolvedValue(makeUser({ isActive: false }));

    await expect(service.refresh('507f1f77bcf86cd799439011', 'refresh-token')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(matched.save).toHaveBeenCalled();
  });

  it('logout without refresh token revokes all sessions', async () => {
    (refreshModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });
    (sessionModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });

    await expect(service.logout('507f1f77bcf86cd799439011')).resolves.toEqual({ ok: true });
    expect(refreshModel.updateMany).toHaveBeenCalled();
    expect(sessionModel.updateMany).toHaveBeenCalled();
  });

  it('logout with refresh token revokes only the matched session when found', async () => {
    const matched = { tokenHash: 'hash', save: jest.fn() };
    (refreshModel.find as jest.Mock).mockReturnValue({ exec: () => Promise.resolve([matched]) });
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    (sessionModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });

    await expect(service.logout('507f1f77bcf86cd799439011', 'refresh-token')).resolves.toEqual({ ok: true });
    expect(matched.save).toHaveBeenCalled();
    expect(sessionModel.updateMany).toHaveBeenCalled();
  });

  it('getMe returns the mapped profile dto', async () => {
    const user = makeUser();
    (usersService.findById as jest.Mock).mockResolvedValue(user);

    await expect(service.getMe('user-1')).resolves.toEqual({ id: 'user-1', email: user.email });
    expect(usersService.toMeDto).toHaveBeenCalledWith(user);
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

  it('requestPasswordReset sends an email when smtp is configured', async () => {
    const user = makeUser();
    const sendMail = jest.fn().mockResolvedValue(undefined);
    (usersService.findByEmail as jest.Mock).mockResolvedValue(user);
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    appConfig.smtpHost = 'smtp.example.com';
    appConfig.smtpPort = 587;
    appConfig.smtpSecure = false;
    appConfig.smtpUser = 'user';
    appConfig.smtpPass = 'pass';
    appConfig.smtpFrom = 'noreply@example.com';

    await expect(service.requestPasswordReset('user@example.com', 'email')).resolves.toEqual({
      ok: true,
      expiresInMinutes: appConfig.resetPasswordExpiresMinutes
    });

    expect(nodemailer.createTransport).toHaveBeenCalled();
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'noreply@example.com',
        to: 'user@example.com',
        subject: 'Réinitialisation du mot de passe'
      })
    );
  });

  it('requestPasswordReset can send email without smtp auth credentials', async () => {
    const user = makeUser();
    const sendMail = jest.fn().mockResolvedValue(undefined);
    (usersService.findByEmail as jest.Mock).mockResolvedValue(user);
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    appConfig.smtpHost = 'smtp.example.com';
    appConfig.smtpPort = 2525;
    appConfig.smtpSecure = true;
    appConfig.smtpUser = '';
    appConfig.smtpPass = '';
    appConfig.smtpFrom = 'noreply@example.com';

    await expect(service.requestPasswordReset('user@example.com', 'email')).resolves.toEqual({
      ok: true,
      expiresInMinutes: appConfig.resetPasswordExpiresMinutes
    });

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        auth: undefined
      })
    );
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

  it('resetPassword rejects missing token and code', async () => {
    await expect(service.resetPassword({ newPassword: 'NewPass123!' } as ResetPasswordDto)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('resetPassword rejects code flow when reset metadata is missing', async () => {
    (usersService.findByEmail as jest.Mock)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeUser({ resetCodeHash: undefined, resetCodeExpiresAt: undefined }));

    await expect(
      service.resetPassword({ email: 'missing@example.com', code: '123456', newPassword: 'NewPass123!' } as ResetPasswordDto)
    ).rejects.toThrow('Invalid code');
    await expect(
      service.resetPassword({ email: 'user@example.com', code: '123456', newPassword: 'NewPass123!' } as ResetPasswordDto)
    ).rejects.toThrow('Invalid code');
  });

  it('resetPassword rejects expired token and accepts valid code flow', async () => {
    const expiredUser = makeUser({
      resetTokenHash: 'hash',
      resetTokenExpiresAt: new Date(Date.now() - 60_000)
    });
    const validUser = makeUser({
      email: 'user@example.com'
    });
    const code = '123456';
    const { createHash } = jest.requireActual('crypto') as typeof import('crypto');
    validUser.resetCodeHash = createHash('sha256').update(code).digest('hex');
    validUser.resetCodeExpiresAt = new Date(Date.now() + 60_000);

    (usersService.findByResetTokenHash as jest.Mock).mockResolvedValue(expiredUser);
    (usersService.findByEmail as jest.Mock).mockResolvedValue(validUser);
    (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
    (refreshModel.updateMany as jest.Mock).mockReturnValue({ exec: () => Promise.resolve(undefined) });

    await expect(
      service.resetPassword({ token: 'token', newPassword: 'NewPass123!' } as ResetPasswordDto)
    ).rejects.toBeInstanceOf(UnauthorizedException);

    await expect(
      service.resetPassword({
        email: 'user@example.com',
        code,
        newPassword: 'NewPass123!'
      } as ResetPasswordDto)
    ).resolves.toEqual({ ok: true });

    expect(usersService.updatePasswordHash).toHaveBeenCalledWith('user-1', 'new-hash');
  });
});
