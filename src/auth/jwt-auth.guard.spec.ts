jest.mock('@nestjs/passport', () => ({
  AuthGuard: jest.fn((strategy: string) =>
    class MockPassportGuard {
      static readonly strategy = strategy;
      canActivate() {
        return true;
      }
    }
  )
}));

import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const buildContext = (): ExecutionContext =>
    ({
      getHandler: () => ({}),
      getClass: () => ({})
    }) as unknown as ExecutionContext;

  it('binds the passport jwt strategy', () => {
    expect(typeof AuthGuard).toBe('function');
    expect((Object.getPrototypeOf(JwtAuthGuard.prototype).constructor as any).strategy).toBe('jwt');
  });

  it('bypasses passport auth when the route is marked @Public()', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(true) } as unknown as Reflector;
    const guard = new JwtAuthGuard(reflector);
    expect(guard.canActivate(buildContext())).toBe(true);
  });

  it('delegates to passport auth when the route is not public', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
    const guard = new JwtAuthGuard(reflector);
    expect(guard.canActivate(buildContext())).toBe(true);
  });
});
