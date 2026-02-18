import { BadRequestException, ConflictException, Injectable, Logger, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomInt } from 'crypto';
import * as nodemailer from 'nodemailer';
import {
  AuthSessionDto,
  AuthTokenDto,
  LoginRequestDto,
  MeDto,
  RegisterRequestDto
} from 'personal-cloud-shared';
import { appConfig } from '../common/config';
import { UsersService } from '../users/users.service';
import { UserDocument } from '../users/schemas/user.schema';
import { RefreshToken, RefreshTokenDocument } from './schemas/refresh-token.schema';
import { UserSession, UserSessionDocument } from './schemas/user-session.schema';
import { ResetPasswordDto } from './dto/auth-request.dto';

const DEFAULT_ADMIN_EMAIL = 'admin@example.com';
const DEFAULT_ADMIN_PASSWORD = 'Admin123!';

export type RegisterPayload = {
  email: string;
  password: string;
  displayName: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
};

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    @InjectModel(RefreshToken.name) private readonly refreshModel: Model<RefreshTokenDocument>,
    @InjectModel(UserSession.name) private readonly sessionModel: Model<UserSessionDocument>
  ) {}

  async onModuleInit() {
    if (!appConfig.bootstrapAdminEnabled) {
      this.logger.log('Admin bootstrap disabled');
      return;
    }

    if (appConfig.isProd) {
      if (
        appConfig.bootstrapAdminEmail.trim().toLowerCase() === DEFAULT_ADMIN_EMAIL.toLowerCase() ||
        appConfig.bootstrapAdminPassword === DEFAULT_ADMIN_PASSWORD
      ) {
        throw new Error(
          'Refusing to bootstrap admin in production with default ADMIN_EMAIL/ADMIN_PASSWORD. ' +
            'Set strong credentials or disable BOOTSTRAP_ADMIN_ENABLED.'
        );
      }
      if (appConfig.bootstrapAdminPassword.length < 12) {
        throw new Error('ADMIN_PASSWORD must be at least 12 characters when BOOTSTRAP_ADMIN_ENABLED=true in production.');
      }
    }

    try {
      const adminEmail = appConfig.bootstrapAdminEmail.trim().toLowerCase();
      const existing = await this.usersService.findByEmail(adminEmail);
      if (!existing) {
        const passwordHash = await bcrypt.hash(appConfig.bootstrapAdminPassword, 10);
        await this.usersService.create({
          email: adminEmail,
          passwordHash,
          displayName: appConfig.bootstrapAdminDisplayName || 'Admin',
          role: 'admin'
        });
        // eslint-disable-next-line no-console
        console.log(`[bootstrap] Admin créé: ${adminEmail}`);
      }
    } catch (err: unknown) {
      // eslint-disable-next-line no-console
      console.error('[bootstrap] Impossible de créer l’admin par défaut', err);
    }
  }

  
  async register(payload: RegisterPayload, meta?: { userAgent?: string; ip?: string }): Promise<AuthSessionDto> {
    const existingUser = await this.usersService.findByEmail(payload.email);
    if (existingUser) {
      // Si l'utilisateur existe déjà et que le mot de passe correspond, on renvoie simplement une session.
      const match = await bcrypt.compare(payload.password, existingUser.passwordHash);
      if (!match) {
        throw new ConflictException('Email already in use');
      }
      if (existingUser.isActive === false) {
        throw new UnauthorizedException('Account pending admin approval');
      }
      return this.buildAuthResponse(existingUser, meta);
    }
    const passwordHash = await bcrypt.hash(payload.password, 10);
    await this.usersService.create({
      ...payload,
      passwordHash,
      role: 'user',
      isActive: false
    });
    throw new UnauthorizedException('Account pending admin approval');
  }

  
  async login(body: LoginRequestDto, meta?: { userAgent?: string; ip?: string }): Promise<AuthSessionDto> {
    const { email, password } = body;
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      this.logger.warn(`Login failed: unknown email (${this.safeEmail(email)}) from ${this.safeIp(meta?.ip)}`);
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.isActive === false) {
      this.logger.warn(`Login blocked: disabled account (${this.safeEmail(email)})`);
      throw new UnauthorizedException('Account disabled');
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) {
      this.logger.warn(`Login failed: invalid password (${this.safeEmail(email)}) from ${this.safeIp(meta?.ip)}`);
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.usersService.updateLastLogin(user._id.toString());
    return this.buildAuthResponse(user, meta);
  }

  async refresh(userId: string, refreshToken: string, meta?: { userAgent?: string; ip?: string }): Promise<AuthSessionDto> {
    const storedTokens = await this.refreshModel
      .find({ userId: new Types.ObjectId(userId), revokedAt: { $exists: false } })
      .exec();

    if (storedTokens.length === 0) {
      this.logger.warn(`Refresh failed: no active token for user=${userId} ip=${this.safeIp(meta?.ip)}`);
      throw new UnauthorizedException('Refresh token not found');
    }

    const matched = await this.findMatchingRefreshToken(storedTokens, refreshToken);
    if (!matched) {
      await this.revokeAllSessions(userId);
      this.logger.warn(`Refresh token reuse detected for user=${userId} ip=${this.safeIp(meta?.ip)}; sessions revoked`);
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (matched.expiresAt <= new Date()) {
      matched.revokedAt = new Date();
      await matched.save();
      throw new UnauthorizedException('Refresh token expired');
    }

    matched.revokedAt = new Date();
    await matched.save();
    await this.sessionModel
      .updateMany({ userId: new Types.ObjectId(userId), refreshTokenHash: matched.tokenHash }, { revokedAt: new Date() })
      .exec();

    const user = await this.usersService.findById(userId);
    if (user.isActive === false) {
      this.logger.warn(`Refresh blocked: disabled account user=${userId}`);
      throw new UnauthorizedException('Account disabled');
    }
    return this.buildAuthResponse(user, meta);
  }

  async logout(userId: string, refreshToken?: string): Promise<{ ok: true }> {
    if (!refreshToken) {
      await this.revokeAllSessions(userId);
      return { ok: true };
    }

    const active = await this.refreshModel
      .find({ userId: new Types.ObjectId(userId), revokedAt: { $exists: false } })
      .exec();
    const matched = await this.findMatchingRefreshToken(active, refreshToken);
    if (matched) {
      matched.revokedAt = new Date();
      await matched.save();
      await this.sessionModel
        .updateMany(
          { userId: new Types.ObjectId(userId), refreshTokenHash: matched.tokenHash, revokedAt: { $exists: false } },
          { revokedAt: new Date() }
        )
        .exec();
    }
    return { ok: true };
  }

  async getMe(userId: string): Promise<MeDto> {
    const user = await this.usersService.findById(userId);
    return this.usersService.toMeDto(user);
  }

  private async buildAuthResponse(user: UserDocument, meta?: { userAgent?: string; ip?: string }): Promise<AuthSessionDto> {
    const payload = { sub: user._id.toString(), email: user.email, role: user.role };
    const accessToken = this.jwtService.sign(payload);
    const refreshToken = this.jwtService.sign(payload, {
      secret: appConfig.refreshSecret,
      expiresIn: appConfig.refreshExpiresIn,
      issuer: appConfig.refreshIssuer,
      audience: appConfig.refreshAudience
    });

    const refreshHash = await bcrypt.hash(refreshToken, 10);
    await this.refreshModel.create({
      userId: user._id,
      tokenHash: refreshHash,
      expiresAt: new Date(Date.now() + appConfig.refreshExpiresIn * 1000)
    });
    await this.sessionModel.create({
      userId: user._id,
      refreshTokenHash: refreshHash,
      userAgent: meta?.userAgent,
      ip: meta?.ip,
      lastSeenAt: new Date()
    });

    const token: AuthTokenDto = {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresInSeconds: appConfig.jwtExpiresIn
    };

    return {
      token,
      user: this.usersService.toUserDto(user)
    } as AuthSessionDto;
  }

  private async findMatchingRefreshToken(
    tokens: RefreshTokenDocument[],
    refreshToken: string
  ): Promise<RefreshTokenDocument | null> {
    for (const token of tokens) {
      // Constant-time compare via bcrypt
      // eslint-disable-next-line no-await-in-loop
      const matches = await bcrypt.compare(refreshToken, token.tokenHash);
      if (matches) return token;
    }
    return null;
  }

  private async revokeAllSessions(userId: string): Promise<void> {
    const now = new Date();
    await this.refreshModel
      .updateMany({ userId: new Types.ObjectId(userId), revokedAt: { $exists: false } }, { revokedAt: now })
      .exec();
    await this.sessionModel
      .updateMany({ userId: new Types.ObjectId(userId), revokedAt: { $exists: false } }, { revokedAt: now })
      .exec();
  }

  private safeEmail(email?: string): string {
    const value = (email || '').trim().toLowerCase();
    if (!value) return 'unknown';
    const [local, domain] = value.split('@');
    if (!domain) return 'unknown';
    const masked = local.length <= 2 ? `${local[0] || '*'}*` : `${local.slice(0, 2)}***`;
    return `${masked}@${domain}`;
  }

  private safeIp(ip?: string): string {
    if (!ip) return 'unknown';
    return ip.replace(/[^0-9a-fA-F:.,]/g, '').slice(0, 64) || 'unknown';
  }

  async requestPasswordReset(email: string, mode: 'email' | 'code' | 'both') {
    const safeEmail = email.toLowerCase().trim();
    const user = await this.usersService.findByEmail(safeEmail);
    if (!user) {
      return { ok: true };
    }

    const expiresMinutes = appConfig.resetPasswordExpiresMinutes;
    const expiresAt = new Date(Date.now() + expiresMinutes * 60 * 1000);

    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');

    const code = String(randomInt(100000, 1000000));
    const codeHash = createHash('sha256').update(code).digest('hex');

    user.resetTokenHash = tokenHash;
    user.resetTokenExpiresAt = expiresAt;
    user.resetCodeHash = codeHash;
    user.resetCodeExpiresAt = expiresAt;
    await user.save();

    const resetUrl = `${appConfig.resetPasswordUrl}?token=${token}`;

    if (mode === 'email' || mode === 'both') {
      await this.trySendResetEmail(user.email, resetUrl);
    }

    if (mode === 'code' || mode === 'both') {
      // eslint-disable-next-line no-console
      console.log(`[reset] code ${user.email}: ${code} (expire ${expiresMinutes} min)`);
    }

    const response: { ok: true; expiresInMinutes: number; code?: string; resetUrl?: string } = {
      ok: true,
      expiresInMinutes: expiresMinutes
    };
    if (appConfig.resetDebugReturnCode) {
      response.code = code;
      response.resetUrl = resetUrl;
    }
    return response;
  }

  async resetPassword(body: ResetPasswordDto) {
    const { token, email, code, newPassword } = body;
    if (!token && !(email && code)) {
      throw new BadRequestException('Token or code required');
    }

    let user: UserDocument | null = null;
    if (token) {
      const hash = createHash('sha256').update(token).digest('hex');
      user = await this.usersService.findByResetTokenHash(hash);
      if (!user || !user.resetTokenExpiresAt || user.resetTokenExpiresAt < new Date()) {
        throw new UnauthorizedException('Reset token expired');
      }
    } else if (email && code) {
      user = await this.usersService.findByEmail(email);
      if (!user || !user.resetCodeHash || !user.resetCodeExpiresAt) {
        throw new UnauthorizedException('Invalid code');
      }
      const codeHash = createHash('sha256').update(code).digest('hex');
      if (user.resetCodeHash !== codeHash || user.resetCodeExpiresAt < new Date()) {
        throw new UnauthorizedException('Invalid code');
      }
    }

    if (!user) {
      throw new UnauthorizedException('Reset not allowed');
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.usersService.updatePasswordHash(user._id.toString(), passwordHash);
    await this.usersService.clearPasswordReset(user._id.toString());
    await this.refreshModel.updateMany({ userId: user._id, revokedAt: { $exists: false } }, { revokedAt: new Date() }).exec();

    return { ok: true };
  }

  private async trySendResetEmail(email: string, resetUrl: string) {
    if (!appConfig.smtpHost) {
      // eslint-disable-next-line no-console
      console.log(`[reset] email disabled, reset URL: ${resetUrl}`);
      return;
    }

    const transporter = nodemailer.createTransport({
      host: appConfig.smtpHost,
      port: appConfig.smtpPort,
      secure: appConfig.smtpSecure,
      auth: appConfig.smtpUser ? { user: appConfig.smtpUser, pass: appConfig.smtpPass } : undefined
    });

    await transporter.sendMail({
      from: appConfig.smtpFrom,
      to: email,
      subject: 'Réinitialisation du mot de passe',
      text: `Lien de réinitialisation: ${resetUrl}`,
      html: `<p>Pour réinitialiser votre mot de passe, cliquez ici :</p><p><a href="${resetUrl}">${resetUrl}</a></p>`
    });
  }
}
