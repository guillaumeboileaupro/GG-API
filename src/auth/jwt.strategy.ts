import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { appConfig } from '../common/config';
import { UsersService } from '../users/users.service';

const adminEmail = (process.env.ADMIN_EMAIL || '').trim() || 'guillaume.boileaupro@gmail.com';
const adminEmailNormalized = adminEmail.toLowerCase();

export interface JwtPayload {
  sub: string;
  email: string;
  role: 'user' | 'admin';
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly usersService: UsersService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: appConfig.jwtSecret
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
