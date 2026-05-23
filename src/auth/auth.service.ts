import { BadRequestException, ConflictException, Injectable, Logger, OnModuleInit, Optional, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, scryptSync } from 'crypto';
import * as nodemailer from 'nodemailer';
import {
  AuthSessionDto,
  AuthTokenDto,
  LoginRequestDto,
  MeDto,
  RegisterRequestDto
} from 'personal-cloud-shared';
import { appConfig } from '../common/config';
import { EphemeralStateService } from '../common/ephemeral-state.service';
import { SecurityEventService } from '../common/security-event.service';
import { UsersService } from '../users/users.service';
import { UserDocument } from '../users/schemas/user.schema';
import { VaultwardenBridgeService } from '../vault/vaultwarden-bridge.service';
import { RefreshToken, RefreshTokenDocument } from './schemas/refresh-token.schema';
import { UserSession, UserSessionDocument } from './schemas/user-session.schema';
import { ResetPasswordDto } from './dto/auth-request.dto';
import { buildOtpAuthUrl, generateTotpSecret, verifyTotpCode } from './mfa.util';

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
  private readonly mfaSetupPrefix = 'auth:mfa:setup:';
  private readonly mfaSetupTtlMs = 10 * 60 * 1000;
  private readonly mfaIssuer = 'GG-Project';

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    @InjectModel(RefreshToken.name) private readonly refreshModel: Model<RefreshTokenDocument>,
    @InjectModel(UserSession.name) private readonly sessionModel: Model<UserSessionDocument>,
    private readonly stateStore: EphemeralStateService,
    @Optional() private readonly securityEvents?: SecurityEventService,
    @Optional() private readonly vaultwardenBridge?: VaultwardenBridgeService
  ) {}

  async onModuleInit() {
    if (!appConfig.bootstrapAdminEnabled) {
      this.logger.log('Admin bootstrap disabled');
      return;
    }

    const adminEmail = appConfig.bootstrapAdminEmail.trim().toLowerCase();
    const adminPassword = appConfig.bootstrapAdminPassword;
    if (!adminEmail || !adminPassword) {
      throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD must be set when BOOTSTRAP_ADMIN_ENABLED=true.');
    }
    if (adminPassword.length < 12) {
      throw new Error('ADMIN_PASSWORD must be at least 12 characters when BOOTSTRAP_ADMIN_ENABLED=true.');
    }

    try {
      const existing = await this.usersService.findByEmail(adminEmail);
      if (!existing) {
        const passwordHash = await bcrypt.hash(adminPassword, 10);
        await this.usersService.create({
          email: adminEmail,
          passwordHash,
          displayName: appConfig.bootstrapAdminDisplayName || 'Admin',
          role: 'admin'
        });
        const admin = await this.usersService.findByEmail(adminEmail);
        if (admin) {
          await this.vaultwardenBridge?.autoProvisionUser(admin._id.toString(), 'admin');
        }
        this.logger.log(`Bootstrap admin created for ${this.safeEmail(adminEmail)}`);
      }
    } catch (err) {
      this.logger.error('Failed to bootstrap admin account', err instanceof Error ? err.stack : String(err));
    }
  }

  
  async register(payload: RegisterPayload, meta?: { userAgent?: string; ip?: string; requestId?: string }): Promise<AuthSessionDto> {
    const existingUser = await this.usersService.findByEmail(payload.email);
    if (existingUser) {
      // Si l'utilisateur existe déjà et que le mot de passe correspond, on renvoie simplement une session.
      const match = await this.safePasswordCompare(payload.password, existingUser.passwordHash);
      if (!match) {
        throw new ConflictException('Email already in use');
      }
      if (existingUser.isActive === false) {
        throw new UnauthorizedException('Account pending admin approval');
      }
      return this.buildAuthResponse(existingUser, meta);
    }
    const passwordHash = await bcrypt.hash(payload.password, 10);
    const created = await this.usersService.create({
      ...payload,
      passwordHash,
      role: 'user',
      isActive: false
    });
    await this.vaultwardenBridge?.autoProvisionUser(created._id.toString(), 'register');
    throw new UnauthorizedException('Account pending admin approval');
  }

  
  async login(
    body: LoginRequestDto & { otpCode?: string },
    meta?: { userAgent?: string; ip?: string; requestId?: string }
  ): Promise<AuthSessionDto> {
    const { email, password } = body;
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      this.logger.warn(`Login failed: unknown email (${this.safeEmail(email)}) from ${this.safeIp(meta?.ip)}`);
      await this.recordAuthFailure(
        'auth_login_failed',
        `Login failed: unknown email (${this.safeEmail(email)})`,
        meta,
        this.safeEmail(email)
      );
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.isActive === false) {
      this.logger.warn(`Login blocked: disabled account (${this.safeEmail(email)})`);
      await this.recordSecurityEvent({
        type: 'auth_login_blocked_disabled_account',
        severity: 'warn',
        message: `Login blocked for disabled account (${this.safeEmail(email)})`,
        ip: this.safeIp(meta?.ip),
        requestId: meta?.requestId,
        userId: user._id.toString(),
        emailMasked: this.safeEmail(email),
        userAgent: meta?.userAgent
      });
      throw new UnauthorizedException('Account disabled');
    }

    if (appConfig.requireAdminMfa && user.role === 'admin' && !user.mfaEnabled) {
      this.logger.warn(`Login blocked: admin without MFA (${this.safeEmail(email)})`);
      await this.recordSecurityEvent({
        type: 'auth_admin_mfa_required',
        severity: 'alert',
        message: `Admin login blocked: MFA not enabled (${this.safeEmail(email)})`,
        ip: this.safeIp(meta?.ip),
        requestId: meta?.requestId,
        userId: user._id.toString(),
        emailMasked: this.safeEmail(email),
        userAgent: meta?.userAgent
      });
      throw new UnauthorizedException('Admin MFA required');
    }

    const match = await this.safePasswordCompare(password, user.passwordHash);
    if (!match) {
      this.logger.warn(`Login failed: invalid password (${this.safeEmail(email)}) from ${this.safeIp(meta?.ip)}`);
      await this.recordAuthFailure(
        'auth_login_failed',
        `Login failed: invalid password (${this.safeEmail(email)})`,
        meta,
        this.safeEmail(email),
        user._id.toString()
      );
      throw new UnauthorizedException('Invalid credentials');
    }

    this.ensureMfaIfEnabled(user, body.otpCode);
    await this.usersService.updateLastLogin(user._id.toString());
    await this.vaultwardenBridge?.autoProvisionUser(user._id.toString(), 'login');
    return this.buildAuthResponse(user, meta);
  }

  async setupMfa(userId: string): Promise<{ secret: string; otpauthUrl: string; expiresInSeconds: number }> {
    const user = await this.usersService.findById(userId);
    const secret = generateTotpSecret();
    await this.stateStore.setJson(this.mfaSetupKey(userId), { secret }, this.mfaSetupTtlMs);
    return {
      secret,
      otpauthUrl: buildOtpAuthUrl(this.mfaIssuer, user.email, secret),
      expiresInSeconds: Math.floor(this.mfaSetupTtlMs / 1000)
    };
  }

  async enableMfa(userId: string, code: string): Promise<{ ok: true }> {
    const pending = await this.stateStore.consumeJson<{ secret: string }>(this.mfaSetupKey(userId));
    if (!pending?.secret) {
      throw new BadRequestException('MFA setup expired, restart setup');
    }
    if (!verifyTotpCode(pending.secret, code)) {
      throw new UnauthorizedException('Invalid MFA code');
    }
    const user = await this.usersService.findById(userId);
    const encrypted = this.encryptMfaSecret(pending.secret);
    user.mfaEnabled = true;
    user.mfaSecretEnc = encrypted.enc;
    user.mfaSecretIv = encrypted.iv;
    user.mfaSecretTag = encrypted.tag;
    await user.save();
    return { ok: true };
  }

  async disableMfa(userId: string, payload: { password: string; code: string }): Promise<{ ok: true }> {
    const user = await this.usersService.findById(userId);
    const passwordOk = await bcrypt.compare(payload.password, user.passwordHash);
    if (!passwordOk) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!user.mfaEnabled) {
      return { ok: true };
    }
    const secret = this.resolveMfaSecret(user);
    if (!verifyTotpCode(secret, payload.code)) {
      throw new UnauthorizedException('Invalid MFA code');
    }
    user.mfaEnabled = false;
    user.mfaSecretEnc = undefined;
    user.mfaSecretIv = undefined;
    user.mfaSecretTag = undefined;
    await user.save();
    return { ok: true };
  }

  async refresh(userId: string, refreshToken: string, meta?: { userAgent?: string; ip?: string; requestId?: string }): Promise<AuthSessionDto> {
    const userObjectId = this.toObjectIdOrUnauthorized(userId, 'Invalid refresh token');
    const storedTokens = await this.refreshModel
      .find({ userId: userObjectId, revokedAt: { $exists: false } })
      .exec();

    if (storedTokens.length === 0) {
      this.logger.warn(`Refresh failed: no active token for user=${userId} ip=${this.safeIp(meta?.ip)}`);
      await this.recordSecurityEvent({
        type: 'auth_refresh_failed_no_active_token',
        severity: 'warn',
        message: 'Refresh failed: no active token',
        ip: this.safeIp(meta?.ip),
        requestId: meta?.requestId,
        userId,
        userAgent: meta?.userAgent
      });
      throw new UnauthorizedException('Refresh token not found');
    }

    const matched = await this.findMatchingRefreshToken(storedTokens, refreshToken);
    if (!matched) {
      await this.revokeAllSessions(userId);
      this.logger.warn(`Refresh token reuse detected for user=${userId} ip=${this.safeIp(meta?.ip)}; sessions revoked`);
      await this.recordSecurityEvent({
        type: 'auth_refresh_reuse_detected',
        severity: 'alert',
        message: 'Refresh token reuse detected; all sessions revoked',
        ip: this.safeIp(meta?.ip),
        requestId: meta?.requestId,
        userId,
        userAgent: meta?.userAgent,
        metadata: {
          action: 'revoke_all_sessions'
        }
      });
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (matched.expiresAt <= new Date()) {
      matched.revokedAt = new Date();
      await matched.save();
      await this.recordSecurityEvent({
        type: 'auth_refresh_expired',
        severity: 'warn',
        message: 'Expired refresh token used',
        ip: this.safeIp(meta?.ip),
        requestId: meta?.requestId,
        userId,
        userAgent: meta?.userAgent
      });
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
    const userObjectId = this.toObjectIdOrUnauthorized(userId, 'Invalid refresh token');
    if (!refreshToken) {
      await this.revokeAllSessions(userId);
      return { ok: true };
    }

    const active = await this.refreshModel
      .find({ userId: userObjectId, revokedAt: { $exists: false } })
      .exec();
    const matched = await this.findMatchingRefreshToken(active, refreshToken);
    if (matched) {
      matched.revokedAt = new Date();
      await matched.save();
      await this.sessionModel
        .updateMany(
          { userId: userObjectId, refreshTokenHash: matched.tokenHash, revokedAt: { $exists: false } },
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

  private async buildAuthResponse(user: UserDocument, meta?: { userAgent?: string; ip?: string; requestId?: string }): Promise<AuthSessionDto> {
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
      const matches = await this.safePasswordCompare(refreshToken, token.tokenHash);
      if (matches) return token;
    }
    return null;
  }

  private async revokeAllSessions(userId: string): Promise<void> {
    const userObjectId = this.toObjectIdOrUnauthorized(userId, 'Invalid refresh token');
    const now = new Date();
    await this.refreshModel
      .updateMany({ userId: userObjectId, revokedAt: { $exists: false } }, { revokedAt: now })
      .exec();
    await this.sessionModel
      .updateMany({ userId: userObjectId, revokedAt: { $exists: false } }, { revokedAt: now })
      .exec();
  }

  private async safePasswordCompare(plain: string, hash?: string | null): Promise<boolean> {
    if (!hash || typeof hash !== 'string' || !hash.trim()) {
      return false;
    }
    try {
      return await bcrypt.compare(plain, hash);
    } catch {
      return false;
    }
  }

  private toObjectIdOrUnauthorized(userId: string, message: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(userId)) {
      throw new UnauthorizedException(message);
    }
    return new Types.ObjectId(userId);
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

  private async recordAuthFailure(
    type: string,
    message: string,
    meta?: { userAgent?: string; ip?: string; requestId?: string },
    emailMasked?: string,
    userId?: string
  ): Promise<void> {
    if (!this.securityEvents) {
      return;
    }
    await this.securityEvents.appendWithSpikeAlert(
      {
        type,
        severity: 'warn',
        message,
        ip: this.safeIp(meta?.ip),
        requestId: meta?.requestId,
        userId,
        emailMasked: emailMasked || '',
        userAgent: meta?.userAgent
      },
      {
        spikeType: 'auth_login_failed_spike'
      }
    );
  }

  private async recordSecurityEvent(event: {
    type: string;
    severity?: 'info' | 'warn' | 'alert';
    message?: string;
    ip?: string;
    requestId?: string;
    userId?: string;
    emailMasked?: string;
    userAgent?: string;
    metadata?: Record<string, JsonValue>;
  }): Promise<void> {
    if (!this.securityEvents) {
      return;
    }
    await this.securityEvents.append(event);
  }

  private ensureMfaIfEnabled(user: UserDocument, otpCode?: string): void {
    if (!user.mfaEnabled) {
      return;
    }
    const code = (otpCode || '').trim();
    if (!code) {
      throw new UnauthorizedException('MFA code required');
    }
    const secret = this.resolveMfaSecret(user);
    if (!verifyTotpCode(secret, code)) {
      throw new UnauthorizedException('Invalid MFA code');
    }
  }

  private resolveMfaSecret(user: UserDocument): string {
    if (!user.mfaSecretEnc || !user.mfaSecretIv || !user.mfaSecretTag) {
      throw new UnauthorizedException('MFA secret not configured');
    }
    try {
      const key = scryptSync(appConfig.sessionSecret, 'mfa_secret', 32);
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(user.mfaSecretIv, 'base64'));
      decipher.setAuthTag(Buffer.from(user.mfaSecretTag, 'base64'));
      const secret = Buffer.concat([
        decipher.update(Buffer.from(user.mfaSecretEnc, 'base64')),
        decipher.final()
      ]).toString('utf8');
      if (!secret) {
        throw new UnauthorizedException('MFA secret not configured');
      }
      return secret;
    } catch {
      throw new UnauthorizedException('Invalid MFA secret');
    }
  }

  private encryptMfaSecret(secret: string): { enc: string; iv: string; tag: string } {
    const iv = randomBytes(12);
    const key = scryptSync(appConfig.sessionSecret, 'mfa_secret', 32);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]).toString('base64');
    return {
      enc,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64')
    };
  }

  private mfaSetupKey(userId: string): string {
    return `${this.mfaSetupPrefix}${userId}`;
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
      this.logger.log(`Password reset code generated for ${this.safeEmail(user.email)} (expires ${expiresMinutes} min)`);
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
      this.logger.warn(`SMTP not configured; password reset email skipped for ${this.safeEmail(email)}`);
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
