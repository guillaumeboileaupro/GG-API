import { buildOtpAuthUrl, computeTotpCode, generateTotpSecret, verifyTotpCode } from './mfa.util';

describe('mfa.util', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('generates a base32 secret from random bytes', () => {
    const secret = generateTotpSecret();

    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(secret.length).toBeGreaterThanOrEqual(32);
  });

  it('encodes residual base32 bits when random bytes are not aligned to 5-bit blocks', () => {
    jest.doMock('crypto', () => ({
      ...jest.requireActual('crypto'),
      randomBytes: jest.fn(() => Buffer.from([0xff]))
    }));

    try {
      jest.isolateModules(() => {
        const { generateTotpSecret: isolatedGenerateTotpSecret } = require('./mfa.util') as typeof import('./mfa.util');
        expect(isolatedGenerateTotpSecret()).toBe('74');
      });
    } finally {
      jest.dontMock('crypto');
      jest.resetModules();
    }
  });

  it('builds an otpauth url with encoded label and issuer', () => {
    const url = buildOtpAuthUrl('GG Project', 'user@example.com', 'SECRET123');

    expect(url).toBe(
      'otpauth://totp/GG%20Project%3Auser%40example.com?secret=SECRET123&issuer=GG%20Project&algorithm=SHA1&digits=6&period=30'
    );
  });

  it('computes a 6-digit TOTP code deterministically', () => {
    const code = computeTotpCode('JBSWY3DPEHPK3PXP', 0);

    expect(code).toMatch(/^\d{6}$/);
    expect(code).toBe(computeTotpCode('JBSWY3DPEHPK3PXP', 0));
  });

  it('verifies a code within the default time window', () => {
    const now = 1_710_000_000_000;
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const secret = 'JBSWY3DPEHPK3PXP';
    const currentCode = computeTotpCode(secret, now);

    expect(verifyTotpCode(secret, currentCode)).toBe(true);
  });

  it('rejects malformed tokens and tokens outside the time window', () => {
    const now = 1_710_000_000_000;
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const secret = 'JBSWY3DPEHPK3PXP';
    const oldCode = computeTotpCode(secret, now - 120_000);

    expect(verifyTotpCode(secret, 'abc123')).toBe(false);
    expect(verifyTotpCode(secret, '12345')).toBe(false);
    expect(verifyTotpCode(secret, oldCode, 0)).toBe(false);
  });
});
