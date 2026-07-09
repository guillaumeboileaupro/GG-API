import { ForbiddenException } from '@nestjs/common';
import { AdminOnlyGuard } from './admin.guard';

const makeContext = (user: Record<string, any> | null | undefined) =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ user })
    })
  }) as any;

describe('AdminOnlyGuard', () => {
  let guard: AdminOnlyGuard;

  beforeEach(() => {
    guard = new AdminOnlyGuard();
  });

  it('rejects unauthenticated and non-admin users', () => {
    expect(() => guard.canActivate(makeContext(undefined))).toThrow(new ForbiddenException('Admin only'));
    expect(() => guard.canActivate(makeContext({ role: 'user' }))).toThrow(new ForbiddenException('Admin only'));
  });

  it('allows admin users', () => {
    expect(guard.canActivate(makeContext({ role: 'admin' }))).toBe(true);
  });
});
