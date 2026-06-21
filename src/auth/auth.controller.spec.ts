import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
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

  it('logout delegates to service and clears both refresh cookies', async () => {
    authService.logout.mockResolvedValue(undefined);
    const req = { headers: {}, cookies: { pc_rt: 'refresh-token' } } as any;
    const res = makeResponse();

    const result = await controller.logout({ userId: 'u1' }, {}, req, res as any);

    expect(authService.logout).toHaveBeenCalledWith('u1', 'refresh-token');
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ ok: true });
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
});
