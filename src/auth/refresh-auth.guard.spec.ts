jest.mock('@nestjs/passport', () => ({
  AuthGuard: jest.fn((strategy: string) =>
    class MockPassportGuard {
      static readonly strategy = strategy;
    }
  )
}));

import { AuthGuard } from '@nestjs/passport';
import { RefreshAuthGuard } from './refresh-auth.guard';

describe('RefreshAuthGuard', () => {
  it('binds the passport jwt-refresh strategy', () => {
    expect(typeof AuthGuard).toBe('function');
    expect((Object.getPrototypeOf(RefreshAuthGuard.prototype).constructor as any).strategy).toBe('jwt-refresh');
    expect(new RefreshAuthGuard()).toBeInstanceOf(RefreshAuthGuard);
  });
});
