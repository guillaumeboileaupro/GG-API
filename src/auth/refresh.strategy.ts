import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Request } from 'express';
import { appConfig } from '../common/config';
import { JwtPayload } from './jwt.strategy';

const refreshCookieExtractor = (req: Request | undefined): string | null => {
  const cookies = (req as Request & { cookies?: Record<string, string | undefined> } | undefined)?.cookies;
  const token = (cookies?.pc_rt || '').trim();
  return token || null;
};

@Injectable()
export class RefreshStrategy extends PassportStrategy(Strategy, 'jwt-refresh') {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        refreshCookieExtractor,
        ExtractJwt.fromAuthHeaderAsBearerToken()
      ]),
      ignoreExpiration: false,
      secretOrKey: appConfig.refreshSecret,
      issuer: appConfig.refreshIssuer,
      audience: appConfig.refreshAudience,
      jsonWebTokenOptions: {
        clockTolerance: appConfig.jwtClockToleranceSec
      }
    });
  }

  validate(payload: JwtPayload) {
    return { userId: payload.sub, email: payload.email, role: payload.role };
  }
}
