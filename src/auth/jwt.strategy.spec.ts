import { UnauthorizedException } from '@nestjs/common';
import { appConfig } from '../common/config';
import { JwtStrategy } from './jwt.strategy';

type AnyObj = Record<string, any>;

const makeUser = (overrides: AnyObj = {}) => ({
  _id: { toString: () => overrides.id ?? 'user-1' },
  email: overrides.email ?? 'user@example.com',
  role: overrides.role ?? 'user',
  isActive: overrides.isActive ?? true
});

describe('JwtStrategy', () => {
  let usersService: AnyObj;
  let strategy: JwtStrategy;
  const originalJwtSecret = appConfig.jwtSecret;

  beforeEach(() => {
    appConfig.jwtSecret = 's'.repeat(32);
    usersService = {
      findById: jest.fn()
    };
    strategy = new JwtStrategy(usersService as any);
  });

  afterEach(() => {
    appConfig.jwtSecret = originalJwtSecret;
  });

  it('extracts access tokens from bearer headers and cookies', () => {
    const extractor = (strategy as any)._jwtFromRequest as (req: AnyObj) => string | null;

    expect(extractor({ headers: { authorization: 'Bearer access-token' } })).toBe('access-token');
    expect(extractor({ headers: { cookie: 'foo=1; pc_at=cookie%20token' } })).toBe('cookie token');
    expect(extractor({ headers: { cookie: 'foo=1; pc_at=%E0%A4%A' } })).toBe('%E0%A4%A');
    expect(extractor({ headers: { cookie: 'foo=1' } })).toBeNull();
  });

  it('returns a sanitized auth user for active accounts', async () => {
    usersService.findById.mockResolvedValue(makeUser({ id: 'user-42', role: 'admin' }));

    await expect(
      strategy.validate({ sub: 'user-42', email: 'admin@example.com', role: 'admin' })
    ).resolves.toEqual({
      userId: 'user-42',
      email: 'user@example.com',
      role: 'admin'
    });
  });

  it('rejects disabled accounts and repository failures without leaking internals', async () => {
    usersService.findById.mockResolvedValueOnce(makeUser({ isActive: false }));
    await expect(
      strategy.validate({ sub: 'user-1', email: 'user@example.com', role: 'user' })
    ).rejects.toThrow(new UnauthorizedException('Account disabled'));

    usersService.findById.mockRejectedValueOnce(new Error('db down'));
    await expect(
      strategy.validate({ sub: 'user-1', email: 'user@example.com', role: 'user' })
    ).rejects.toThrow(new UnauthorizedException('Invalid token'));
  });
});
