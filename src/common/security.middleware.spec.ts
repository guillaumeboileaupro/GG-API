const mockMemoryLimiterInstances: Array<Record<string, any>> = [];
const mockRedisLimiterInstances: Array<Record<string, any>> = [];

jest.mock('crypto', () => {
  const actual = jest.requireActual('crypto');
  return {
    ...actual,
    randomUUID: jest.fn(() => 'generated-request-id'),
    randomBytes: jest.fn((size: number) => Buffer.alloc(size, 1))
  };
});

jest.mock('ioredis', () => {
  class MockRedis {
    status = 'wait';
    on = jest.fn();
    connect = jest.fn().mockRejectedValue(new Error('redis unavailable'));
  }

  return {
    __esModule: true,
    default: MockRedis
  };
});

jest.mock('./rate-limiter-compat', () => ({
  RateLimiterMemory: jest.fn().mockImplementation((options: Record<string, any>) => {
    const instance = {
      options,
      consume: jest.fn()
    };
    mockMemoryLimiterInstances.push(instance);
    return instance;
  }),
  RateLimiterRedis: jest.fn().mockImplementation((options: Record<string, any>) => {
    const instance = {
      options,
      consume: jest.fn()
    };
    mockRedisLimiterInstances.push(instance);
    return instance;
  }),
  RateLimiterRes: class RateLimiterRes {}
}));

import { appConfig } from './config';
import {
  configureSecurityEventRecorder,
  csrfProtectionMiddleware,
  httpsEnforcementMiddleware,
  originEnforcementMiddleware,
  rateLimitMiddleware,
  requestIdMiddleware,
  securityHeadersMiddleware
} from './security.middleware';

type AnyObj = Record<string, any>;

const flushPromises = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve));
};

const makeReq = (overrides: AnyObj = {}): AnyObj => ({
  method: 'GET',
  path: '/',
  url: '/',
  originalUrl: '/',
  headers: {},
  cookies: undefined,
  ip: '127.0.0.1',
  socket: { remoteAddress: '127.0.0.1' },
  ...overrides
});

const makeRes = (): AnyObj => {
  const res: AnyObj = {
    setHeader: jest.fn(),
    redirect: jest.fn(),
    status: jest.fn(),
    json: jest.fn(),
    cookie: jest.fn()
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
};

const getMemoryLimiter = (bucket: string): AnyObj => {
  const limiter = mockMemoryLimiterInstances.find((instance) => instance.options?.keyPrefix === `pc:rate:${bucket}`);
  if (!limiter) {
    throw new Error(`Missing memory limiter for ${bucket}`);
  }
  return limiter;
};

describe('security middleware', () => {
  const originalForceHttps = appConfig.forceHttps;
  const originalStrictOriginCheck = appConfig.strictOriginCheck;
  const originalEnableSecurityHeaders = appConfig.enableSecurityHeaders;
  const originalEnableCsrfProtection = appConfig.enableCsrfProtection;
  const originalIsProd = appConfig.isProd;

  beforeEach(() => {
    appConfig.forceHttps = originalForceHttps;
    appConfig.strictOriginCheck = originalStrictOriginCheck;
    appConfig.enableSecurityHeaders = originalEnableSecurityHeaders;
    appConfig.enableCsrfProtection = originalEnableCsrfProtection;
    appConfig.isProd = originalIsProd;
    configureSecurityEventRecorder(null);

    for (const limiter of [...mockMemoryLimiterInstances, ...mockRedisLimiterInstances]) {
      limiter.consume.mockReset();
    }
  });

  afterEach(() => {
    appConfig.forceHttps = originalForceHttps;
    appConfig.strictOriginCheck = originalStrictOriginCheck;
    appConfig.enableSecurityHeaders = originalEnableSecurityHeaders;
    appConfig.enableCsrfProtection = originalEnableCsrfProtection;
    appConfig.isProd = originalIsProd;
    configureSecurityEventRecorder(null);
    jest.clearAllMocks();
  });

  it('redirects insecure GET requests to HTTPS and records a security event', () => {
    appConfig.forceHttps = true;
    const events: AnyObj[] = [];
    configureSecurityEventRecorder((event) => events.push(event));
    const req = makeReq({
      method: 'GET',
      originalUrl: '/admin?tab=users',
      headers: { host: 'api.example.com', 'user-agent': 'jest' },
      secure: false
    });
    const res = makeRes();
    const next = jest.fn();

    httpsEnforcementMiddleware(req as any, res as any, next);

    expect(res.redirect).toHaveBeenCalledWith(308, 'https://api.example.com/admin?tab=users');
    expect(next).not.toHaveBeenCalled();
    expect(events).toEqual([
      expect.objectContaining({
        type: 'insecure_transport_blocked',
        method: 'GET',
        path: '/admin?tab=users',
        userAgent: 'jest'
      })
    ]);
  });

  it('blocks insecure non-idempotent requests when HTTPS is required', () => {
    appConfig.forceHttps = true;
    const req = makeReq({
      method: 'POST',
      path: '/auth/login',
      originalUrl: '/auth/login',
      headers: { host: 'api.example.com' }
    });
    const res = makeRes();

    httpsEnforcementMiddleware(req as any, res as any, jest.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ message: 'HTTPS required' });
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it('allows trusted state-changing requests and blocks untrusted origins', () => {
    appConfig.strictOriginCheck = true;
    const allowedReq = makeReq({
      method: 'POST',
      path: '/settings/security',
      headers: { origin: appConfig.frontendBaseUrl }
    });
    const allowedNext = jest.fn();

    originEnforcementMiddleware(allowedReq as any, makeRes() as any, allowedNext);
    expect(allowedNext).toHaveBeenCalled();

    const events: AnyObj[] = [];
    configureSecurityEventRecorder((event) => events.push(event));
    const blockedReq = makeReq({
      method: 'POST',
      path: '/settings/security',
      headers: {
        origin: 'https://evil.example.com',
        referer: 'https://evil.example.com/payload',
        'user-agent': 'evil-client'
      },
      cookies: { pc_rt: 'refresh-token' }
    });
    const blockedRes = makeRes();

    originEnforcementMiddleware(blockedReq as any, blockedRes as any, jest.fn());

    expect(blockedRes.status).toHaveBeenCalledWith(403);
    expect(blockedRes.json).toHaveBeenCalledWith({ message: 'Origin denied' });
    expect(events).toEqual([
      expect.objectContaining({
        type: 'origin_check_failed',
        path: '/settings/security',
        method: 'POST',
        metadata: expect.objectContaining({
          origin: 'https://evil.example.com',
          referer: 'https://evil.example.com/payload',
          hasSessionContext: true
        })
      })
    ]);
  });

  it('sets strict security headers and no-store headers on auth endpoints', () => {
    appConfig.enableSecurityHeaders = true;
    appConfig.isProd = true;
    appConfig.forceHttps = true;
    const req = makeReq({ path: '/auth/login' });
    const res = makeRes();
    const next = jest.fn();

    securityHeadersMiddleware(req as any, res as any, next);

    expect(res.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(res.setHeader).toHaveBeenCalledWith('X-Frame-Options', 'DENY');
    expect(res.setHeader).toHaveBeenCalledWith('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store, max-age=0');
    expect(res.setHeader).toHaveBeenCalledWith('Pragma', 'no-cache');
    expect(next).toHaveBeenCalled();
  });

  it('preserves valid request ids and replaces malformed ones', () => {
    const validReq = makeReq({ headers: { 'x-request-id': 'valid-id-1234' } });
    const validRes = makeRes();

    requestIdMiddleware(validReq as any, validRes as any, jest.fn());

    expect(validReq.requestId).toBe('valid-id-1234');
    expect(validRes.setHeader).toHaveBeenCalledWith('X-Request-Id', 'valid-id-1234');

    const invalidReq = makeReq({ headers: { 'x-request-id': 'bad' } });
    const invalidRes = makeRes();

    requestIdMiddleware(invalidReq as any, invalidRes as any, jest.fn());

    expect(invalidReq.requestId).toBe('generated-request-id');
    expect(invalidRes.setHeader).toHaveBeenCalledWith('X-Request-Id', 'generated-request-id');
  });

  it('issues a CSRF cookie and rejects state-changing requests with missing or invalid token', () => {
    appConfig.enableCsrfProtection = true;
    const req = makeReq({
      method: 'POST',
      path: '/mail/send',
      headers: {}
    });
    const res = makeRes();
    const next = jest.fn();

    csrfProtectionMiddleware(req as any, res as any, next);

    expect(res.cookie).toHaveBeenCalledWith(
      appConfig.csrfCookieName,
      expect.any(String),
      expect.objectContaining({
        httpOnly: false,
        sameSite: 'strict',
        path: '/'
      })
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ message: 'CSRF token invalid' });
    expect(next).not.toHaveBeenCalled();
  });

  it('accepts matching CSRF tokens and exempt callback routes', () => {
    appConfig.enableCsrfProtection = true;
    const matchingReq = makeReq({
      method: 'POST',
      path: '/settings/account',
      headers: { [appConfig.csrfHeaderName]: 'known-token' },
      cookies: { [appConfig.csrfCookieName]: 'known-token' }
    });
    const matchingNext = jest.fn();

    csrfProtectionMiddleware(matchingReq as any, makeRes() as any, matchingNext);
    expect(matchingNext).toHaveBeenCalled();

    const exemptReq = makeReq({
      method: 'POST',
      path: '/mail/google/callback'
    });
    const exemptNext = jest.fn();

    csrfProtectionMiddleware(exemptReq as any, makeRes() as any, exemptNext);
    expect(exemptNext).toHaveBeenCalled();
  });

  it('applies auth rate-limit headers on success and 429 on exhaustion', async () => {
    const events: AnyObj[] = [];
    configureSecurityEventRecorder((event) => events.push(event));
    const authLimiter = getMemoryLimiter('auth');
    authLimiter.consume.mockResolvedValueOnce({ remainingPoints: 3, msBeforeNext: 1200 });

    const successReq = makeReq({ path: '/auth/login', headers: { authorization: 'Bearer token' } });
    const successRes = makeRes();
    const successNext = jest.fn();

    rateLimitMiddleware(successReq as any, successRes as any, successNext);
    await flushPromises();

    expect(successRes.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', expect.any(String));
    expect(successRes.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', '3');
    expect(successNext).toHaveBeenCalled();

    authLimiter.consume.mockRejectedValueOnce({ remainingPoints: 0, msBeforeNext: 2400 });
    const blockedReq = makeReq({ path: '/auth/login', method: 'POST', headers: { 'user-agent': 'jest' } });
    const blockedRes = makeRes();

    rateLimitMiddleware(blockedReq as any, blockedRes as any, jest.fn());
    await flushPromises();

    expect(blockedRes.status).toHaveBeenCalledWith(429);
    expect(blockedRes.json).toHaveBeenCalledWith({ error: 'rate_limited', retryAfterSec: 3 });
    expect(events).toEqual([
      expect.objectContaining({
        type: 'rate_limit_hit',
        method: 'POST',
        path: '/auth/login',
        metadata: expect.objectContaining({
          bucket: 'auth',
          retryAfterSec: 3
        })
      })
    ]);
  });
});
