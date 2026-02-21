import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { MailCsrfService } from './csrf.service';

@Injectable()
export class MailCsrfGuard implements CanActivate {
  constructor(private readonly csrf: MailCsrfService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const method = req.method?.toUpperCase?.() ?? 'GET';
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return true;
    }
    const userId = req.user?.userId;
    if (!userId) {
      throw new ForbiddenException('Missing user');
    }
    const token = req.headers['x-csrf-token'];
    if (!(await this.csrf.validate(userId, typeof token === 'string' ? token : undefined))) {
      throw new ForbiddenException('Invalid CSRF token');
    }
    return true;
  }
}
