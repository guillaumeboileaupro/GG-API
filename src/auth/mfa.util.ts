import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const leftPad = (value: string, size: number): string => value.padStart(size, '0');

const encodeBase32 = (input: Buffer): string => {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of input) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
};

const decodeBase32 = (secret: string): Buffer => {
  const normalized = secret.toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of normalized) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
};

const counterBuffer = (counter: number): Buffer => {
  const buf = Buffer.alloc(8);
  let work = BigInt(counter);
  for (let i = 7; i >= 0; i -= 1) {
    buf[i] = Number(work & 0xffn);
    work >>= 8n;
  }
  return buf;
};

const dynamicTruncate = (hmac: Buffer): number => {
  const offset = hmac[hmac.length - 1] & 0x0f;
  return (
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff)
  );
};

const safeEquals = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
};

export const generateTotpSecret = (): string => encodeBase32(randomBytes(20));

export const buildOtpAuthUrl = (issuer: string, accountName: string, secret: string): string => {
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const safeIssuer = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${safeIssuer}&algorithm=SHA1&digits=6&period=30`;
};

export const computeTotpCode = (secret: string, timestampMs: number): string => {
  const key = decodeBase32(secret);
  const counter = Math.floor(timestampMs / 1000 / 30);
  const digest = createHmac('sha1', key).update(counterBuffer(counter)).digest();
  const code = dynamicTruncate(digest) % 1_000_000;
  return leftPad(String(code), 6);
};

export const verifyTotpCode = (secret: string, token: string, window: number = 1): boolean => {
  const normalizedToken = token.trim();
  if (!/^\d{6}$/.test(normalizedToken)) {
    return false;
  }
  const now = Date.now();
  for (let drift = -window; drift <= window; drift += 1) {
    const code = computeTotpCode(secret, now + drift * 30_000);
    if (safeEquals(code, normalizedToken)) {
      return true;
    }
  }
  return false;
};
