import { Logger } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { randomBytes, randomUUID } from 'crypto';
import Redis from 'ioredis';
import { appConfig } from './config';
import { RateLimiterMemory, RateLimiterRedis, RateLimiterRes } from './rate-limiter-compat';

type RateBucket = 'default' | 'auth' | 'oauth' | 'contact';

type RateLimitRule = {
  windowMs: number;
  max: number;
};

type SecurityEventInput = {
  type: string;
  severity?: 'info' | 'warn' | 'alert';
  message?: string;
  ip?: string;
  requestId?: string;
  userId?: string;
  emailMasked?: string;
  path?: string;
  method?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
};

type SecurityEventRecorder = (event: SecurityEventInput) => void;

const logger = new Logger('SecurityMiddleware');

const REQUEST_ID_HEADER = 'x-request-id';
const requestIdPattern = /^[A-Za-z0-9._:-]{8,128}$/;

const rateRules: Record<RateBucket, RateLimitRule> = {
  default: { windowMs: appConfig.rateLimitWindowMs, max: appConfig.rateLimitMax },
  auth: { windowMs: appConfig.rateLimitAuthWindowMs, max: appConfig.rateLimitAuthMax },
  oauth: { windowMs: appConfig.rateLimitOauthWindowMs, max: appConfig.rateLimitOauthMax },
  contact: { windowMs: appConfig.rateLimitContactWindowMs, max: appConfig.rateLimitContactMax }
};

const memoryLimiters: Record<RateBucket, RateLimiterMemory> = {
  default: createMemoryLimiter('default'),
  auth: createMemoryLimiter('auth'),
  oauth: createMemoryLimiter('oauth'),
  contact: createMemoryLimiter('contact')
};

let redisClient: Redis | null = null;
let redisLimiters: Record<RateBucket, RateLimiterRedis> | null = null;
let redisDisabledUntil = 0;
let redisWarned = false;

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

const csrfExemptPath = [
  /^\/auth\/login$/,
  /^\/auth\/register$/,
  /^\/auth\/forgot\/request$/,
  /^\/auth\/forgot\/confirm$/,
  /^\/auth\/google\/callback$/,
  /^\/contacts\/google\/callback$/,
  /^\/mail\/google\/callback$/,
  /^\/cv\/linkedin\/callback$/,
  /^\/photos\/[^/]+\/raw\/render$/,
  /^\/photos\/[^/]+\/raw\/export$/
];

const securityAllowedOrigins = new Set<string>(
  [appConfig.frontendBaseUrl, appConfig.appPublicUrl, appConfig.corsOrigin, ...appConfig.corsAllowedOrigins]
    .map((origin) => origin.trim())
    .filter(Boolean)
);

let securityEventRecorder: SecurityEventRecorder | null = null;

export const configureSecurityEventRecorder = (recorder: SecurityEventRecorder | null): void => {
  securityEventRecorder = recorder;
};

export const httpsEnforcementMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  if (!appConfig.forceHttps) {
    return next();
  }
  if (isSecureRequest(req)) {
    return next();
  }

  const host = getHeaderValue(req.headers.host);
  const path = req.originalUrl || req.url || '/';
  const method = (req.method || 'GET').toUpperCase();
  const ip = extractClientIp(req);

  recordSecurityEvent({
    type: 'insecure_transport_blocked',
    severity: 'warn',
    message: 'HTTP request blocked/redirected because FORCE_HTTPS is enabled',
    ip,
    requestId: getRequestId(req),
    path,
    method,
    userAgent: getHeaderValue(req.headers['user-agent'])
  });

  if ((method === 'GET' || method === 'HEAD') && host) {
    res.redirect(308, `https://${host}${path}`);
    return;
  }
  res.status(400).json({ message: 'HTTPS required' });
};

export const originEnforcementMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  if (!appConfig.strictOriginCheck) {
    return next();
  }

  const method = (req.method || 'GET').toUpperCase();
  if (safeMethods.has(method)) {
    return next();
  }

  const path = req.path || '/';
  if (path.startsWith('/health')) {
    return next();
  }

  const origin = getHeaderValue(req.headers.origin);
  const referer = getHeaderValue(req.headers.referer);
  const authHeader = getHeaderValue(req.headers.authorization);
  const cookies = parseCookies(req);
  const hasSessionContext = Boolean(authHeader || cookies.pc_rt || cookies.pc_csrf);

  if (!origin && !referer && !hasSessionContext) {
    return next();
  }

  const originToCheck = origin || originFromUrl(referer);
  if (!originToCheck || !securityAllowedOrigins.has(originToCheck)) {
    const ip = extractClientIp(req);
    logger.warn(`Origin enforcement failed path=${path} method=${method} origin=${originToCheck || 'missing'}`);
    recordSecurityEvent({
      type: 'origin_check_failed',
      severity: 'warn',
      message: 'Origin/referer validation failed for state-changing request',
      ip,
      requestId: getRequestId(req),
      path,
      method,
      userAgent: getHeaderValue(req.headers['user-agent']),
      metadata: {
        origin: origin || '',
        referer: referer || '',
        hasSessionContext
      }
    });
    res.status(403).json({ message: 'Origin denied' });
    return;
  }

  next();
};

export const securityHeadersMiddleware = (_req: Request, res: Response, next: NextFunction): void => {
  const req = _req;
  if (!appConfig.enableSecurityHeaders) {
    return next();
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=()'
  );
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');

  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://accounts.google.com https://oauth2.googleapis.com https://www.googleapis.com https://www.linkedin.com https://api.linkedin.com",
    "form-action 'self' https://accounts.google.com https://www.linkedin.com"
  ].join('; ');
  res.setHeader('Content-Security-Policy', csp);

  if (appConfig.isProd && appConfig.forceHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }

  if (isSensitiveAuthPath(req.path || '')) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
  }

  next();
};

export const requestIdMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const incomingHeader = req.headers[REQUEST_ID_HEADER];
  const incoming = typeof incomingHeader === 'string' ? incomingHeader.trim() : '';
  const requestId = requestIdPattern.test(incoming) ? incoming : randomUUID();
  (req as Request & { requestId?: string }).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
};

export const csrfProtectionMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  if (!appConfig.enableCsrfProtection) {
    return next();
  }

  const cookies = parseCookies(req);
  const cookieName = appConfig.csrfCookieName;
  let csrfCookie = cookies[cookieName];
  if (!csrfCookie) {
    csrfCookie = randomBytes(24).toString('hex');
  }

  res.cookie(cookieName, csrfCookie, {
    httpOnly: false,
    secure: appConfig.isProd || isSecureRequest(req),
    sameSite: 'strict',
    maxAge: appConfig.csrfCookieTtlSec * 1000,
    path: '/'
  });

  const method = (req.method || 'GET').toUpperCase();
  if (safeMethods.has(method)) {
    return next();
  }

  const path = req.path || '';
  if (csrfExemptPath.some((rule) => rule.test(path))) {
    return next();
  }

  const headerKey = appConfig.csrfHeaderName;
  const headerValue = req.headers[headerKey];
  const csrfHeader = typeof headerValue === 'string' ? headerValue : Array.isArray(headerValue) ? headerValue[0] : '';
  if (!csrfHeader || csrfHeader !== csrfCookie) {
    logger.warn(`CSRF validation failed path=${path || '/'} method=${method} requestId=${getRequestId(req)}`);
    res.status(403).json({ message: 'CSRF token invalid' });
    return;
  }

  next();
};

export const rateLimitMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const bucket = resolveRateBucket(req.path || '');
  const key = `${bucket}:${extractClientKey(req)}`;
  void consumeRateLimit(bucket, key)
    .then((result) => {
      applyRateLimitHeaders(res, bucket, result);
      next();
    })
    .catch((error) => {
      const rateError = toRateLimiterRes(error);
      if (!rateError) {
        logger.warn(`Rate limiter fallback due to error requestId=${getRequestId(req)}`);
        return next();
      }
      applyRateLimitHeaders(res, bucket, rateError);
      const retryAfter = Math.max(1, Math.ceil(rateError.msBeforeNext / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      logger.warn(`Rate limit hit bucket=${bucket} requestId=${getRequestId(req)}`);
      recordSecurityEvent({
        type: 'rate_limit_hit',
        severity: 'warn',
        message: `Rate limit hit (${bucket})`,
        ip: extractClientIp(req),
        requestId: getRequestId(req),
        path: req.path || '/',
        method: (req.method || 'GET').toUpperCase(),
        userAgent: getHeaderValue(req.headers['user-agent']),
        metadata: {
          bucket,
          retryAfterSec: retryAfter
        }
      });
      res.status(429).json({ error: 'rate_limited', retryAfterSec: retryAfter });
    });
};

const resolveRateBucket = (path: string): RateBucket => {
  if (path.startsWith('/auth/login') || path.startsWith('/auth/register') || path.startsWith('/auth/refresh') || path.startsWith('/auth/forgot/')) {
    return 'auth';
  }
  if (path.startsWith('/auth/google/') || path.startsWith('/contacts/google/') || path.startsWith('/cv/linkedin/')) {
    return 'oauth';
  }
  if (path.startsWith('/public/contact')) {
    return 'contact';
  }
  return 'default';
};

const isSensitiveAuthPath = (path: string): boolean => {
  return (
    path.startsWith('/auth/login') ||
    path.startsWith('/auth/register') ||
    path.startsWith('/auth/refresh') ||
    path.startsWith('/auth/me')
  );
};

const applyRateLimitHeaders = (res: Response, bucket: RateBucket, rate: RateLimiterRes): void => {
  const rule = rateRules[bucket];
  const resetSec = Math.max(1, Math.ceil(rate.msBeforeNext / 1000));
  res.setHeader('X-RateLimit-Limit', String(rule.max));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, rate.remainingPoints)));
  res.setHeader('X-RateLimit-Reset', String(resetSec));
};

const parseCookies = (req: Request): Record<string, string> => {
  const parsed = (req as Request & { cookies?: Record<string, unknown> }).cookies;
  if (parsed && typeof parsed === 'object') {
    const result: Record<string, string> = {};
    for (const [name, value] of Object.entries(parsed)) {
      if (typeof value === 'string') {
        result[name] = value;
      }
    }
    return result;
  }

  const raw = req.headers.cookie;
  if (!raw) return {};
  const result: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const [name, ...valueParts] = part.trim().split('=');
    if (!name) continue;
    const value = valueParts.join('=');
    try {
      result[name] = decodeURIComponent(value);
    } catch {
      result[name] = value;
    }
  }
  return result;
};

const getHeaderValue = (value: string | string[] | undefined): string => {
  if (Array.isArray(value)) {
    return (value[0] || '').trim();
  }
  return (value || '').trim();
};

const originFromUrl = (value: string): string => {
  const raw = (value || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return parsed.origin;
  } catch {
    return '';
  }
};

const isSecureRequest = (req: Request): boolean => {
  if ((req as Request & { secure?: boolean }).secure === true) {
    return true;
  }
  const protoHeader = getHeaderValue(req.headers['x-forwarded-proto']).split(',')[0]?.trim().toLowerCase();
  return protoHeader === 'https';
};

const decodeJwtSub = (token: string | undefined): string | null => {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { sub?: string };
    return payload?.sub || null;
  } catch {
    return null;
  }
};

const extractClientKey = (req: Request): string => {
  const ip = extractClientIp(req);
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const sub = decodeJwtSub(token);
  return sub ? `${ip}:${sub}` : ip;
};

const extractClientIp = (req: Request): string => {
  const forwarded = req.headers['x-forwarded-for'];
  const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : Array.isArray(forwarded) ? forwarded[0] : '';
  return (forwardedIp || req.ip || req.socket.remoteAddress || 'unknown').replace(/[^0-9a-fA-F:.,]/g, '').slice(0, 64) || 'unknown';
};

function createMemoryLimiter(bucket: RateBucket): RateLimiterMemory {
  const rule = rateRules[bucket];
  return new RateLimiterMemory({
    keyPrefix: `pc:rate:${bucket}`,
    points: rule.max,
    duration: Math.max(1, Math.ceil(rule.windowMs / 1000))
  });
}

const createRedisLimiters = (): Record<RateBucket, RateLimiterRedis> => {
  if (!redisClient) {
    redisClient = new Redis({
      host: appConfig.redisHost,
      port: appConfig.redisPort,
      password: appConfig.redisPassword || undefined,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false
    });

    redisClient.on('error', (error) => {
      if (!redisWarned) {
        logger.warn(`Redis unavailable for rate limit, using memory fallback: ${error.message}`);
        redisWarned = true;
      }
    });
  }

  return {
    default: createRedisLimiter('default'),
    auth: createRedisLimiter('auth'),
    oauth: createRedisLimiter('oauth'),
    contact: createRedisLimiter('contact')
  };
};

const createRedisLimiter = (bucket: RateBucket): RateLimiterRedis => {
  const rule = rateRules[bucket];
  return new RateLimiterRedis({
    storeClient: redisClient as Redis,
    keyPrefix: `pc:rate:${bucket}`,
    points: rule.max,
    duration: Math.max(1, Math.ceil(rule.windowMs / 1000))
  });
};

const consumeRateLimit = async (bucket: RateBucket, key: string): Promise<RateLimiterRes> => {
  const redisLimiter = await getRedisLimiter(bucket);
  if (redisLimiter) {
    try {
      return await redisLimiter.consume(key);
    } catch (error) {
      const rateError = toRateLimiterRes(error);
      if (rateError) {
        throw rateError;
      }
      redisDisabledUntil = Date.now() + 60_000;
      logger.warn(`Disabling Redis rate limiter for 60s due to error: ${getErrorMessage(error)}`);
    }
  }

  return memoryLimiters[bucket].consume(key);
};

const getRedisLimiter = async (bucket: RateBucket): Promise<RateLimiterRedis | null> => {
  if (Date.now() < redisDisabledUntil) {
    return null;
  }

  try {
    if (!redisLimiters) {
      redisLimiters = createRedisLimiters();
    }
    if (redisClient?.status === 'wait') {
      await redisClient.connect();
    }
    return redisLimiters[bucket];
  } catch (error) {
    redisDisabledUntil = Date.now() + 60_000;
    logger.warn(`Failed to initialize Redis rate limiter, using memory fallback: ${getErrorMessage(error)}`);
    return null;
  }
};

const toRateLimiterRes = (value: unknown): RateLimiterRes | null => {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<RateLimiterRes>;
  if (typeof candidate.msBeforeNext === 'number') {
    return candidate as RateLimiterRes;
  }
  return null;
};

const getRequestId = (req: Request): string =>
  (req as Request & { requestId?: string }).requestId || 'n/a';

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  return String(error);
};

const recordSecurityEvent = (event: SecurityEventInput): void => {
  if (!securityEventRecorder) {
    return;
  }
  try {
    securityEventRecorder(event);
  } catch (error: unknown) {
    logger.warn(`Unable to record security event: ${getErrorMessage(error)}`);
  }
};
