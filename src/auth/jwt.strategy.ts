import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Request } from 'express';
import { appConfig } from '../common/config';
import { UsersService } from '../users/users.service';

const adminEmail = (process.env.ADMIN_EMAIL || '').trim() || 'guillaume.boileaupro@gmail.com';
const adminEmailNormalized = adminEmail.toLowerCase();

const cookieTokenExtractor = (req: Request | undefined): string | null => {
  const raw = req?.headers?.cookie;
  if (!raw) return null;
  const entries = raw.split(';').map((entry) => entry.trim());
  for (const entry of entries) {
    if (!entry.startsWith('pc_at=')) continue;
    const value = entry.slice('pc_at='.length);
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
};

export interface JwtPayload {
  sub: string;
  email: string;
  role: 'user' | 'admin';
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly usersService: UsersService) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        cookieTokenExtractor
      ]),
      ignoreExpiration: false,
      secretOrKey: appConfig.jwtSecret,
      issuer: appConfig.jwtIssuer,
      audience: appConfig.jwtAudience,
      jsonWebTokenOptions: {
        clockTolerance: appConfig.jwtClockToleranceSec
      }
    });
  }

  async validate(payload: JwtPayload) {
    try {
      const user = await this.usersService.findById(payload.sub);
      if (user.isActive === false) {
        throw new UnauthorizedException('Account disabled');
      }
      const email = (user.email || '').toLowerCase();
      if (email && adminEmailNormalized && email === adminEmailNormalized) {
        if (user.role !== 'admin') {
          user.role = 'admin';
          await user.save();
        }
      } else if (user.role === 'admin') {
        user.role = 'user';
        await user.save();
      }
      return { userId: user._id.toString(), email: user.email, role: user.role };
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        throw err;
      }
      return { userId: payload.sub, email: payload.email, role: payload.role };
    }
  }
}
