import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { RefreshToken, RefreshTokenDocument } from '../auth/schemas/refresh-token.schema';
import { UserSession, UserSessionDocument } from '../auth/schemas/user-session.schema';
import { UsersService } from '../users/users.service';

@Injectable()
export class SecurityService {
  constructor(
    private readonly usersService: UsersService,
    @InjectModel(RefreshToken.name) private readonly refreshModel: Model<RefreshTokenDocument>,
    @InjectModel(UserSession.name) private readonly sessionModel: Model<UserSessionDocument>
  ) {}

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await this.usersService.findById(userId);
    const match = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!match) {
      throw new ForbiddenException('Invalid credentials');
    }
    const hash = await bcrypt.hash(newPassword, 10);
    await this.usersService.updatePasswordHash(userId, hash);
    await this.revokeAllSessions(userId, false);
    return { ok: true };
  }

  async listSessions(userId: string, currentUserAgent?: string, currentIp?: string) {
    const sessions = await this.sessionModel
      .find({ userId: new Types.ObjectId(userId), revokedAt: { $exists: false } })
      .sort({ lastSeenAt: -1 })
      .exec();

    return sessions.map((session) => ({
      id: session._id.toString(),
      userAgent: session.userAgent || 'Unknown',
      ip: session.ip || 'Unknown',
      createdAt: session.createdAt,
      lastSeenAt: session.lastSeenAt || session.createdAt,
      isCurrent:
        !!currentUserAgent && !!currentIp && session.userAgent === currentUserAgent && session.ip === currentIp
    }));
  }

  async revokeSession(userId: string, sessionId: string) {
    const session = await this.sessionModel.findById(sessionId).exec();
    if (!session) throw new NotFoundException('Session not found');
    if (session.userId.toString() !== userId) throw new ForbiddenException();

    session.revokedAt = new Date();
    await session.save();
    await this.refreshModel
      .updateMany({ userId: session.userId, tokenHash: session.refreshTokenHash }, { revokedAt: new Date() })
      .exec();
    return { ok: true };
  }

  async revokeAllSessions(userId: string, keepCurrent = true, currentUserAgent?: string, currentIp?: string) {
    const query: Record<string, JsonValue> = { userId: new Types.ObjectId(userId), revokedAt: { $exists: false } };
    const sessions = await this.sessionModel.find(query).exec();
    const toRevoke = sessions.filter((session) => {
      if (!keepCurrent) return true;
      return !(session.userAgent === currentUserAgent && session.ip === currentIp);
    });

    const ids = toRevoke.map((s) => s._id);
    if (ids.length) {
      await this.sessionModel.updateMany({ _id: { $in: ids } }, { revokedAt: new Date() }).exec();
      const tokenHashes = toRevoke.map((s) => s.refreshTokenHash);
      await this.refreshModel
        .updateMany({ userId: new Types.ObjectId(userId), tokenHash: { $in: tokenHashes } }, { revokedAt: new Date() })
        .exec();
    }
    return { ok: true };
  }
}
