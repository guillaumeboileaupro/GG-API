import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { TokenExpiredError } from 'jsonwebtoken';
import { appConfig } from '../common/config';
import { AuthController } from './auth.controller';

type AnyObj = Record<string, any>;

const makeResponse = () => ({
  cookie: jest.fn(),
  clearCookie: jest.fn(),
  setHeader: jest.fn()
});

describe('AuthController', () => {
  let controller: AuthController;
  let authService: AnyObj;
  let jwtService: AnyObj;

  beforeEach(() => {
    authService = {
      register: jest.fn(),
      login: jest.fn(),
      refresh: jest.fn(),
      logout: jest.fn(),
      getMe: jest.fn(),
      requestPasswordReset: jest.fn(),
      resetPassword: jest.fn(),
      setupMfa: jest.fn(),
      enableMfa: jest.fn(),
      disableMfa: jest.fn()
    };
    jwtService = {
      verify: jest.fn()
    };
    controller = new AuthController(authService as any, jwtService as JwtService);
  });

  it('register sets refresh cookie and strips refresh token from response body', async () => {
    authService.register.mockResolvedValue({
      token: { accessToken: 'a', refreshToken: 'r', tokenType: 'Bearer', expiresInSeconds: 3600 },
      user: { id: '1' }
    });
    const req = { headers: { 'user-agent': 'jest' }, ip: '127.0.0.1' } as any;
    const res = makeResponse();

    const result = await controller.register({ email: 'u@test.dev', password: 'Secret123!', displayName: 'User' } as any, req, res as any);

    expect(authService.register).toHaveBeenCalled();
    expect(res.cookie).toHaveBeenCalled();
    expect(result.token.refreshToken).toBeUndefined();
    expect(result.token.accessToken).toBe('a');
  });

  it('login delegates to service and strips refresh token', async () => {
    authService.login.mockResolvedValue({
      token: { accessToken: 'a', refreshToken: 'r', tokenType: 'Bearer', expiresInSeconds: 3600 },
      user: { id: '1' }
    });
    const req = { headers: { 'user-agent': 'jest' }, ip: '127.0.0.1' } as any;
    const res = makeResponse();

    const result = await controller.login({ email: 'u@test.dev', password: 'Secret123!' } as any, req, res as any);

    expect(authService.login).toHaveBeenCalled();
    expect(res.cookie).toHaveBeenCalled();
    expect(result.token.refreshToken).toBeUndefined();
  });

  it('login keeps request metadata trimmed and skips refresh cookie when token is absent', async () => {
    authService.login.mockResolvedValue({
      token: { accessToken: 'a', tokenType: 'Bearer', expiresInSeconds: 3600 },
      user: { id: '1' }
    });
    const req = { headers: { 'user-agent': 'jest' }, ip: '127.0.0.1', requestId: '  req-1  ' } as any;
    const res = makeResponse();

    const result = await controller.login({ email: 'u@test.dev', password: 'Secret123!' } as any, req, res as any);

    expect(authService.login).toHaveBeenCalledWith(expect.any(Object), {
      userAgent: 'jest',
      ip: '127.0.0.1',
      requestId: 'req-1'
    });
    expect(res.cookie).not.toHaveBeenCalled();
    expect(result.token.refreshToken).toBeUndefined();
  });

  it('refresh clears cookies and throws when refresh token is missing', async () => {
    const req = { headers: {}, cookies: {} } as any;
    const res = makeResponse();

    await expect(controller.refresh({}, req, res as any)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
  });

  it('refresh clears cookies and throws when decoded payload is invalid', async () => {
    jwtService.verify.mockImplementation(() => {
      throw new Error('bad token');
    });
    const req = { headers: {}, cookies: { pc_rt: 'refresh-token' } } as any;
    const res = makeResponse();

    await expect(controller.refresh({}, req, res as any)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
  });

  it('refresh clears cookies and rejects expired refresh tokens', async () => {
    jwtService.verify.mockImplementation(() => {
      throw new TokenExpiredError('jwt expired', new Date('2026-07-10T00:00:00.000Z'));
    });
    const req = { headers: { authorization: 'Bearer expired-refresh' }, cookies: {} } as any;
    const res = makeResponse();

    await expect(controller.refresh({}, req, res as any)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(authService.refresh).not.toHaveBeenCalled();
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
  });

  it('refresh accepts bearer token headers and sets a secure forwarded cookie', async () => {
    jwtService.verify.mockReturnValue({ sub: 'u1' });
    authService.refresh.mockResolvedValue({
      token: { accessToken: 'a', refreshToken: 'new-refresh', tokenType: 'Bearer', expiresInSeconds: 3600 },
      user: { id: 'u1' }
    });
    const req = {
      headers: {
        authorization: ['Bearer old-refresh'],
        'user-agent': 'jest',
        'x-forwarded-proto': 'https, http'
      },
      ip: '127.0.0.1',
      requestId: 123
    } as any;
    const res = makeResponse();

    const result = await controller.refresh({}, req, res as any);

    expect(jwtService.verify).toHaveBeenCalledWith('old-refresh', expect.any(Object));
    expect(authService.refresh).toHaveBeenCalledWith('u1', 'old-refresh', {
      userAgent: 'jest',
      ip: '127.0.0.1',
      requestId: undefined
    });
    expect(res.cookie).toHaveBeenCalledWith(
      'pc_rt',
      'new-refresh',
      expect.objectContaining({ path: '/', secure: true, httpOnly: true, sameSite: 'strict' })
    );
    expect(result.token.refreshToken).toBeUndefined();
  });

  it('refresh clears cookies when the service rejects a decoded token', async () => {
    jwtService.verify.mockReturnValue({ sub: 'u1' });
    authService.refresh.mockRejectedValue(new UnauthorizedException('revoked'));
    const req = { headers: { authorization: 'Bearer old-refresh' }, cookies: {} } as any;
    const res = makeResponse();

    await expect(controller.refresh({}, req, res as any)).rejects.toThrow('revoked');

    expect(authService.refresh).toHaveBeenCalledWith('u1', 'old-refresh', {
      userAgent: undefined,
      ip: undefined,
      requestId: undefined
    });
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
  });

  it('refresh clears secure cookies in production mode', async () => {
    const originalIsProd = appConfig.isProd;
    appConfig.isProd = true;

    try {
      const req = { headers: {}, cookies: {} } as any;
      const res = makeResponse();

      await expect(controller.refresh({}, req, res as any)).rejects.toBeInstanceOf(UnauthorizedException);

      expect(res.clearCookie).toHaveBeenCalledWith('pc_rt', expect.objectContaining({ secure: true, path: '/' }));
    } finally {
      appConfig.isProd = originalIsProd;
    }
  });

  it('logout delegates to service and clears both refresh cookies', async () => {
    authService.logout.mockResolvedValue(undefined);
    const req = { headers: {}, cookies: { pc_rt: 'refresh-token' } } as any;
    const res = makeResponse();

    const result = await controller.logout({ userId: 'u1' }, {}, req, res as any);

    expect(authService.logout).toHaveBeenCalledWith('u1', 'refresh-token');
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ ok: true });
  });

  it('logout passes undefined when no usable refresh token exists', async () => {
    authService.logout.mockResolvedValue(undefined);
    const req = { headers: { authorization: 'Bearer    ' }, cookies: { pc_rt: '   ' } } as any;
    const res = makeResponse();

    await expect(controller.logout({ userId: 'u1' }, {}, req, res as any)).resolves.toEqual({ ok: true });

    expect(authService.logout).toHaveBeenCalledWith('u1', undefined);
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
  });

  it('delegates password reset and mfa endpoints', async () => {
    authService.requestPasswordReset.mockResolvedValue({ ok: true });
    authService.resetPassword.mockResolvedValue({ ok: true });
    authService.setupMfa.mockResolvedValue({ secret: 'secret' });
    authService.enableMfa.mockResolvedValue({ ok: true });
    authService.disableMfa.mockResolvedValue({ ok: true });
    authService.getMe.mockResolvedValue({ id: 'u1' });

    await expect(controller.requestPasswordReset({ email: 'u@test.dev', mode: 'both' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.confirmPasswordReset({ token: 'x', newPassword: 'Secret123!' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.setupMfa({ userId: 'u1' })).resolves.toEqual({ secret: 'secret' });
    await expect(controller.enableMfa({ userId: 'u1' }, { code: '123456' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.disableMfa({ userId: 'u1' }, { password: 'Secret123!', code: '123456' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.me({ userId: 'u1' })).resolves.toEqual({ id: 'u1' });
  });

  it('requestPasswordReset defaults mode to both', async () => {
    authService.requestPasswordReset.mockResolvedValue({ ok: true });

    await expect(controller.requestPasswordReset({ email: 'u@test.dev' } as any)).resolves.toEqual({ ok: true });

    expect(authService.requestPasswordReset).toHaveBeenCalledWith('u@test.dev', 'both');
  });

  it('private refresh helpers handle null tokens and non-https forwarded proto', () => {
    jwtService.verify.mockImplementation(() => {
      throw new Error('bad token');
    });

    expect((controller as any).decodeRefreshPayload(null)).toBeNull();
    expect((controller as any).decodeRefreshPayload('bad')).toBeNull();
    expect(
      (controller as any).extractRefreshToken({
        headers: { authorization: 'Basic token' },
        cookies: {}
      })
    ).toBeNull();
    expect(
      (controller as any).refreshCookieBaseOptions({
        headers: { 'x-forwarded-proto': ['http'] }
      })
    ).toEqual({ httpOnly: true, secure: false, sameSite: 'strict' });
  });
});
