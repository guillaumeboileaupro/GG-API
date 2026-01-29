import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';

export function ensureFound<T>(value: T | null | undefined, message = 'Not found'): T {
  if (!value) {
    throw new NotFoundException(message);
  }
  return value;
}

export function ensureOwner(isOwner: boolean, message = 'Forbidden'): void {
  if (!isOwner) {
    throw new ForbiddenException(message);
  }
}

export function ensureAuth(isAuth: boolean, message = 'Unauthorized'): void {
  if (!isAuth) {
    throw new UnauthorizedException(message);
  }
}
