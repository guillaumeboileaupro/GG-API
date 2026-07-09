import { appConfig } from '../common/config';
import { RefreshStrategy } from './refresh.strategy';

describe('RefreshStrategy', () => {
  let strategy: RefreshStrategy;
  const originalRefreshSecret = appConfig.refreshSecret;

  beforeEach(() => {
    appConfig.refreshSecret = 'r'.repeat(32);
    strategy = new RefreshStrategy();
  });

  afterEach(() => {
    appConfig.refreshSecret = originalRefreshSecret;
  });

  it('extracts refresh tokens from cookies first and falls back to bearer headers', () => {
    const extractor = (strategy as any)._jwtFromRequest as (req: Record<string, any>) => string | null;

    expect(
      extractor({
        cookies: { pc_rt: '  refresh-cookie  ' },
        headers: { authorization: 'Bearer bearer-token' }
      })
    ).toBe('refresh-cookie');

    expect(
      extractor({
        cookies: { pc_rt: '   ' },
        headers: { authorization: 'Bearer bearer-token' }
      })
    ).toBe('bearer-token');

    expect(extractor({ cookies: {}, headers: {} })).toBeNull();
  });

  it('maps validated refresh payloads to the auth request shape', () => {
    expect(
      strategy.validate({
        sub: 'user-9',
        email: 'user9@example.com',
        role: 'admin'
      })
    ).toEqual({
      userId: 'user-9',
      email: 'user9@example.com',
      role: 'admin'
    });
  });
});
