import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { appConfig } from '../common/config';
import { JwtPayload } from './jwt.strategy';

@Injectable()
export class RefreshStrategy extends PassportStrategy(Strategy, 'jwt-refresh') {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromBodyField('refreshToken'),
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
