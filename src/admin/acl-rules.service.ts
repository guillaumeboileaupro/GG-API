import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AclRule, AclRuleDocument } from './schemas/acl-rule.schema';
import { User, UserDocument } from '../users/schemas/user.schema';

type PermissionValue = 'read' | 'write' | 'deny';
type TargetType = 'nas' | 'ftp' | 'local' | 'module';

@Injectable()
export class AclRulesService {
  constructor(
    @InjectModel(AclRule.name) private readonly aclModel: Model<AclRuleDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>
  ) {}

  async list(): Promise<AclRuleDocument[]> {
    return this.aclModel.find().sort({ createdAt: -1 }).exec();
  }

  async create(payload: {
    targetType: TargetType;
    targetId?: string | null;
    subjectType: 'group' | 'user';
    subjectId: string;
    permission: PermissionValue;
  }): Promise<AclRuleDocument> {
    const normalizedTargetId = this.normalizeTargetId(payload.targetType, payload.targetId);
    if (payload.targetType !== 'local' && !normalizedTargetId) {
      throw new BadRequestException('Target identifier required');
    }
    const created = new this.aclModel({
      targetType: payload.targetType,
      targetId: normalizedTargetId,
      subjectType: payload.subjectType,
      subjectId: payload.subjectId,
      permission: payload.permission
    });
    return created.save();
  }

  async update(id: string, payload: Partial<{
    targetType: TargetType;
    targetId?: string | null;
    subjectType: 'group' | 'user';
    subjectId: string;
    permission: PermissionValue;
  }>): Promise<AclRuleDocument> {
    const rule = await this.aclModel.findById(new Types.ObjectId(id)).exec();
    if (!rule) throw new NotFoundException('ACL rule not found');

    if (payload.targetType) rule.targetType = payload.targetType;
    if (payload.targetId !== undefined) {
      const normalized = this.normalizeTargetId(rule.targetType, payload.targetId);
      if (rule.targetType !== 'local' && !normalized) {
        throw new BadRequestException('Target identifier required');
      }
      rule.targetId = normalized;
    } else if (payload.targetType === 'local') {
      rule.targetId = null;
    }
    if (payload.subjectType) rule.subjectType = payload.subjectType;
    if (payload.subjectId) rule.subjectId = payload.subjectId;
    if (payload.permission) rule.permission = payload.permission;

    return rule.save();
  }

  async remove(id: string): Promise<void> {
    const rule = await this.aclModel.findById(new Types.ObjectId(id)).exec();
    if (!rule) throw new NotFoundException('ACL rule not found');
    await rule.deleteOne();
  }

  async resolvePermission(
    user: { userId: string; role: string },
    targetType: TargetType,
    targetId?: string | null
  ): Promise<PermissionValue | null> {
    const normalizedTargetId = this.normalizeTargetId(targetType, targetId);
    const userDoc = await this.userModel.findById(new Types.ObjectId(user.userId)).exec();
    const groupIds = (userDoc?.groupIds || []).map((id) => id.toString());

    const subjectQuery = [
      { subjectType: 'user', subjectId: user.userId },
      ...(groupIds.length ? [{ subjectType: 'group', subjectId: { $in: groupIds } }] : [])
    ];

    const query: Record<string, any> = {
      targetType,
      $or: subjectQuery
    };

    if (normalizedTargetId === null) {
      query.$and = [{ $or: [{ targetId: null }, { targetId: { $exists: false } }] }];
    } else {
      query.targetId = normalizedTargetId;
    }

    const rules = await this.aclModel.find(query).exec();

    if (!rules.length) return null;

    if (rules.some((rule) => rule.permission === 'deny')) return 'deny';
    if (rules.some((rule) => rule.permission === 'write')) return 'write';
    if (rules.some((rule) => rule.permission === 'read')) return 'read';
    return null;
  }

  async canAccess(
    user: { userId: string; role: string },
    targetType: TargetType,
    targetId: string | null | undefined,
    required: 'read' | 'write'
  ): Promise<boolean> {
    const permission = await this.resolvePermission(user, targetType, targetId);
    if (permission === 'deny') return false;
    if (permission === 'write') return true;
    if (permission === 'read') return required === 'read';
    if (user.role === 'admin') {
      return required === 'read';
    }
    return false;
  }

  private normalizeTargetId(targetType: TargetType, targetId?: string | null): string | null {
    if (targetType === 'local') return null;
    const trimmed = String(targetId || '').trim();
    return trimmed || null;
  }
}
