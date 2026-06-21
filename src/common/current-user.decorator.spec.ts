import 'reflect-metadata';
import { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { CurrentUser } from './current-user.decorator';

describe('CurrentUser decorator', () => {
  it('returns the authenticated request user', () => {
    const user = {
      userId: 'user-1',
      email: 'user@example.com',
      role: 'admin'
    };

    class TestController {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      handler(@CurrentUser() _user: unknown) {}
    }

    const metadata = Reflect.getMetadata(ROUTE_ARGS_METADATA, TestController, 'handler');
    const entry = Object.values(metadata)[0] as { factory: (_data: unknown, ctx: ExecutionContext) => unknown };
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({ user })
      })
    } as ExecutionContext;

    expect(entry.factory(undefined, ctx)).toBe(user);
  });
});
