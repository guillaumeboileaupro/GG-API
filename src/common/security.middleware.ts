import { Logger } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { appConfig } from './config';

type RateBucket = 'default' | 'auth' | 'oauth' | 'contact';

type RateLimitRule = {
  windowMs: number;
  max: number;
};

type RateLimitEntry = {
  count: number;
  resetAt: number;
};

const logger = new Logger('SecurityMiddleware');
const rateStore = new Map<string, RateLimitEntry>();
let rateTick = 0;

const rateRules: Record<RateBucket, RateLimitRule> = {
  default: { windowMs: appConfig.rateLimitWindowMs, max: appConfig.rateLimitMax },
  auth: { windowMs: appConfig.rateLimitAuthWindowMs, max: appConfig.rateLimitAuthMax },
  oauth: { windowMs: appConfig.rateLimitOauthWindowMs, max: appConfig.rateLimitOauthMax },
  contact: { windowMs: appConfig.rateLimitContactWindowMs, max: appConfig.rateLimitContactMax }
};

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

const csrfExemptPath = [
  /^\/auth\/login$/,
  /^\/auth\/register$/,
  /^\/auth\/refresh$/,
  /^\/auth\/forgot\/request$/,
  /^\/auth\/forgot\/confirm$/,
  /^\/auth\/google\/callback$/,
  /^\/contacts\/google\/callback$/,
  /^\/mail\/google\/callback$/
];

export const securityHeadersMiddleware = (_req: Request, res: Response, next: NextFunction): void => {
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
    "connect-src 'self' https://accounts.google.com https://oauth2.googleapis.com https://www.googleapis.com",
    "form-action 'self' https://accounts.google.com"
  ].join('; ');
  res.setHeader('Content-Security-Policy', csp);

  if (appConfig.isProd && appConfig.forceHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }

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
    secure: appConfig.isProd,
    sameSite: 'lax',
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

  const hasAuthHeader = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
  const hasAccessCookie = Boolean(cookies.pc_at);
  if (!hasAuthHeader && !hasAccessCookie) {
    return next();
  }

  const headerKey = appConfig.csrfHeaderName;
  const headerValue = req.headers[headerKey];
  const csrfHeader = typeof headerValue === 'string' ? headerValue : Array.isArray(headerValue) ? headerValue[0] : '';
  if (!csrfHeader || csrfHeader !== csrfCookie) {
    res.status(403).json({ error: 'csrf_invalid' });
    return;
  }

  next();
};

export const rateLimitMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const now = Date.now();
  rateTick += 1;
  if (rateTick % 512 === 0) {
    cleanupExpiredRateEntries(now);
  }

  const bucket = resolveRateBucket(req.path || '');
  const rule = rateRules[bucket];
  const key = `${bucket}:${extractClientKey(req)}`;

  const current = rateStore.get(key);
  if (!current || current.resetAt <= now) {
    rateStore.set(key, { count: 1, resetAt: now + rule.windowMs });
    return next();
  }

  current.count += 1;
  if (current.count <= rule.max) {
    return next();
  }

  const retryAfter = Math.ceil((current.resetAt - now) / 1000);
  res.setHeader('Retry-After', String(Math.max(1, retryAfter)));
  logger.warn(`Rate limit hit bucket=${bucket} key=${key}`);
  res.status(429).json({ error: 'rate_limited', retryAfterSec: Math.max(1, retryAfter) });
};

const cleanupExpiredRateEntries = (now: number): void => {
  for (const [key, entry] of rateStore.entries()) {
    if (entry.resetAt <= now) {
      rateStore.delete(key);
    }
  }
};

const resolveRateBucket = (path: string): RateBucket => {
  if (path.startsWith('/auth/login') || path.startsWith('/auth/register') || path.startsWith('/auth/refresh') || path.startsWith('/auth/forgot/')) {
    return 'auth';
  }
  if (path.startsWith('/auth/google/') || path.startsWith('/contacts/google/')) {
    return 'oauth';
  }
  if (path.startsWith('/public/contact')) {
    return 'contact';
  }
  return 'default';
};

const parseCookies = (req: Request): Record<string, string> => {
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
  const forwarded = req.headers['x-forwarded-for'];
  const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : Array.isArray(forwarded) ? forwarded[0] : '';
  const ip = forwardedIp || req.ip || req.socket.remoteAddress || 'unknown';
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const sub = decodeJwtSub(token);
  return sub ? `${ip}:${sub}` : ip;
};
