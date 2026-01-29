import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface CurrentUser {
  userId: string;
  email: string;
  role: 'user' | 'admin';
}

export const CurrentUser = createParamDecorator((_, ctx: ExecutionContext): CurrentUser => {
  const request = ctx.switchToHttp().getRequest();
  return request.user as CurrentUser;
});
