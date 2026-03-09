import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Group, GroupDocument } from '../groups/schemas/group.schema';
import { UserFeatureKey, normalizeUserFeatureFlags } from '../users/user-feature-flags';
import { VaultwardenBridgeService } from '../vault/vaultwarden-bridge.service';

type AdminUserDto = {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'user';
  groupIds: string[];
  isActive: boolean;
  featureFlags: Record<UserFeatureKey, boolean>;
  createdAt?: Date;
};

@Injectable()
export class AdminUsersService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Group.name) private readonly groupModel: Model<GroupDocument>,
    @Optional() private readonly vaultwardenBridge?: VaultwardenBridgeService
  ) {}

  async list(): Promise<AdminUserDto[]> {
    const users = await this.userModel.find().sort({ createdAt: -1 }).exec();
    return users.map((user) => this.toDto(user));
  }

  async create(payload: {
    name: string;
    email: string;
    role?: 'admin' | 'user';
    groupIds?: string[];
    password: string;
    isActive?: boolean;
    featureFlags?: Partial<Record<UserFeatureKey, boolean>>;
  }): Promise<AdminUserDto> {
    const email = payload.email.toLowerCase().trim();
    const name = payload.name.trim();
    const existing = await this.userModel.findOne({ email }).exec();
    if (existing) {
      throw new ConflictException('Email already in use');
    }

    const groupIds = await this.resolveGroupIds(payload.groupIds);
    const passwordHash = await bcrypt.hash(payload.password, 10);
    const created = new this.userModel({
      email,
      passwordHash,
      displayName: name,
      role: payload.role ?? 'user',
      groupIds,
      isActive: payload.isActive ?? true,
      featureFlags: normalizeUserFeatureFlags(payload.featureFlags)
    });
    const saved = await created.save();
    await this.applyGroupMembership(saved._id, [], groupIds);
    await this.vaultwardenBridge?.autoProvisionUser(saved._id.toString(), 'admin');
    return this.toDto(saved);
  }

  async update(
    id: string,
    payload: {
      name?: string;
      email?: string;
      role?: 'admin' | 'user';
      groupIds?: string[];
      isActive?: boolean;
      featureFlags?: Partial<Record<UserFeatureKey, boolean>>;
    }
  ): Promise<AdminUserDto> {
    const user = await this.userModel.findById(new Types.ObjectId(id)).exec();
    if (!user) throw new NotFoundException('User not found');

    if (payload.email !== undefined) {
      const email = payload.email.toLowerCase().trim();
      const existing = await this.userModel.findOne({ email, _id: { $ne: user._id } }).exec();
      if (existing) {
        throw new ConflictException('Email already in use');
      }
      user.email = email;
    }
    if (payload.name !== undefined) {
      user.displayName = payload.name.trim();
    }
    if (payload.role) {
      user.role = payload.role;
    }

    if (payload.groupIds) {
      const nextGroupIds = await this.resolveGroupIds(payload.groupIds);
      const prevGroupIds = (user.groupIds || []).map((gid) => gid.toString());
      user.groupIds = nextGroupIds.map((gid) => new Types.ObjectId(gid));
      await this.applyGroupMembership(user._id, prevGroupIds, nextGroupIds);
    }

    if (payload.isActive !== undefined) {
      user.isActive = payload.isActive;
    }
    if (payload.featureFlags) {
      user.featureFlags = normalizeUserFeatureFlags(payload.featureFlags);
    }

    const saved = await user.save();
    return this.toDto(saved);
  }

  async toggleActive(id: string): Promise<AdminUserDto> {
    const user = await this.userModel.findById(new Types.ObjectId(id)).exec();
    if (!user) throw new NotFoundException('User not found');
    user.isActive = !user.isActive;
    const saved = await user.save();
    return this.toDto(saved);
  }

  async resetPassword(id: string): Promise<{ ok: true; tempPassword: string }> {
    const user = await this.userModel.findById(new Types.ObjectId(id)).exec();
    if (!user) throw new NotFoundException('User not found');
    const tempPassword = this.generatePassword();
    user.passwordHash = await bcrypt.hash(tempPassword, 10);
    await user.save();
    return { ok: true, tempPassword };
  }

  async remove(id: string): Promise<void> {
    const user = await this.userModel.findById(new Types.ObjectId(id)).exec();
    if (!user) throw new NotFoundException('User not found');
    const groupIds = (user.groupIds || []).map((gid) => gid.toString());
    await this.applyGroupMembership(user._id, groupIds, []);
    await user.deleteOne();
  }

  private toDto(user: UserDocument): AdminUserDto {
    return {
      id: user._id.toString(),
      name: user.displayName,
      email: user.email,
      role: user.role,
      groupIds: (user.groupIds || []).map((gid) => gid.toString()),
      isActive: user.isActive ?? true,
      featureFlags: normalizeUserFeatureFlags((user.featureFlags || {}) as Partial<Record<UserFeatureKey, boolean>>),
      createdAt: user.createdAt
    };
  }

  private async resolveGroupIds(groupIds?: string[]): Promise<string[]> {
    if (!groupIds?.length) return [];
    const ids = groupIds
      .map((id) => {
        try {
          return new Types.ObjectId(id).toString();
        } catch {
          return '';
        }
      })
      .filter(Boolean);
    if (!ids.length) return [];
    const groups = await this.groupModel.find({ _id: { $in: ids } }).exec();
    return groups.map((g) => g._id.toString());
  }

  private async applyGroupMembership(userId: Types.ObjectId, prevIds: string[], nextIds: string[]) {
    const prev = new Set(prevIds);
    const next = new Set(nextIds);
    const toAdd = Array.from(next).filter((id) => !prev.has(id));
    const toRemove = Array.from(prev).filter((id) => !next.has(id));

    if (toAdd.length) {
      await this.groupModel.updateMany(
        { _id: { $in: toAdd } },
        { $addToSet: { memberUserIds: userId } }
      );
    }
    if (toRemove.length) {
      await this.groupModel.updateMany(
        { _id: { $in: toRemove } },
        { $pull: { memberUserIds: userId } }
      );
    }
  }

  private generatePassword(): string {
    return randomBytes(9).toString('base64url');
  }
}
