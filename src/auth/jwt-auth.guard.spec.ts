jest.mock('@nestjs/passport', () => ({
  AuthGuard: jest.fn((strategy: string) =>
    class MockPassportGuard {
      static readonly strategy = strategy;
    }
  )
}));

import { AuthGuard } from '@nestjs/passport';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  it('binds the passport jwt strategy', () => {
    expect(typeof AuthGuard).toBe('function');
    expect((Object.getPrototypeOf(JwtAuthGuard.prototype).constructor as any).strategy).toBe('jwt');
    expect(new JwtAuthGuard()).toBeInstanceOf(JwtAuthGuard);
  });
});
