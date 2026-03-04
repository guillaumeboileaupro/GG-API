import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { MeDto, UpdateProfileRequestDto, UserDto } from 'personal-cloud-shared';
import { User, UserDocument } from './schemas/user.schema';
import { UserFeatureKey, normalizeUserFeatureFlags } from './user-feature-flags';

interface CreateUserInput {
  email: string;
  passwordHash: string;
  displayName: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  role?: 'user' | 'admin';
  isActive?: boolean;
  featureFlags?: Partial<Record<UserFeatureKey, boolean>>;
}

type UserPublicProfileLinks = {
  github?: string;
  linkedin?: string;
  researchGate?: string;
};

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly userModel: Model<UserDocument>) {}

  private toSlug(value: string): string {
    return (value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private resolveNameParts(user: UserDocument): { first: string; last: string; full: string } {
    const first = (user.firstName || '').trim();
    const last = (user.lastName || '').trim();
    const full = [first, last].filter(Boolean).join(' ').trim() || (user.displayName || '').trim();
    return { first, last, full };
  }

  buildPublicProfileLinks(user: UserDocument): UserPublicProfileLinks {
    const username = (user.username || '').trim();
    const name = this.resolveNameParts(user);

    const links: UserPublicProfileLinks = {};
    if (username) {
      links.github = `https://github.com/${username}`;
      links.linkedin = `https://www.linkedin.com/in/${this.toSlug(username)}`;
      links.researchGate = `https://www.researchgate.net/profile/${this.toSlug(username)}`;
      return links;
    }

    if (name.full) {
      const fullSlug = this.toSlug(name.full);
      if (fullSlug) {
        links.linkedin = `https://www.linkedin.com/in/${fullSlug}`;
        links.researchGate = `https://www.researchgate.net/profile/${fullSlug}`;
      }
    }

    return links;
  }

  async resolvePublicProfileLinks(user: UserDocument): Promise<{
    links: UserPublicProfileLinks;
    reachability: Record<string, { url: string; reachable: boolean | null; status?: number }>;
  }> {
    const links = this.buildPublicProfileLinks(user);
    const reachability: Record<string, { url: string; reachable: boolean | null; status?: number }> = {};

    const entries = Object.entries(links).filter(([, url]) => !!url) as Array<[string, string]>;
    for (const [provider, url] of entries) {
      try {
        const response = await fetch(url, { method: 'HEAD' });
        reachability[provider] = {
          url,
          reachable: response.ok,
          status: response.status
        };
      } catch {
        reachability[provider] = {
          url,
          reachable: null
        };
      }
    }

    return { links, reachability };
  }

  async create(input: CreateUserInput): Promise<UserDocument> {
    const created = new this.userModel({
      email: input.email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      role: input.role ?? 'user',
      isActive: input.isActive ?? true,
      featureFlags: normalizeUserFeatureFlags(input.featureFlags)
    });
    return created.save();
  }

  async findByEmail(email: string): Promise<UserDocument | null> {
    return this.userModel.findOne({ email: email.toLowerCase() }).exec();
  }

  async findById(userId: string): Promise<UserDocument> {
    const user = await this.userModel.findById(new Types.ObjectId(userId)).exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  async updateProfile(
    userId: string,
    body: UpdateProfileRequestDto & { username?: string; bio?: string; avatarAssetId?: string }
  ): Promise<UserDto> {
    const user = await this.findById(userId);

    if (body.displayName !== undefined) user.displayName = body.displayName;
    if (body.avatarUrl !== undefined) user.avatarUrl = body.avatarUrl;
    if (body.bio !== undefined) user.bio = body.bio;
    if (body.avatarAssetId !== undefined) user.avatarAssetId = body.avatarAssetId;
    if (body.firstName !== undefined) user.firstName = body.firstName;
    if (body.username !== undefined) {
      const normalized = body.username.trim();
      if (normalized && normalized !== user.username) {
        const existing = await this.userModel.findOne({ username: normalized, _id: { $ne: user._id } }).exec();
        if (existing) {
          throw new ConflictException('Username already in use');
        }
      }
      user.username = normalized || undefined;
    }

    const saved = await user.save();
    return this.toUserDto(saved);
  }

  toUserDto(user: UserDocument): UserDto {
    const dto = {
      id: user._id.toString(),
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      firstName: user.firstName,
      role: user.role,
      username: user.username,
      bio: user.bio,
      mfaEnabled: user.mfaEnabled === true,
      publicProfileLinks: this.buildPublicProfileLinks(user),
      avatarAssetId: user.avatarAssetId,
      lastLoginAt: user.lastLoginAt?.toISOString(),
      createdAt: user.createdAt?.toISOString(),
      updatedAt: user.updatedAt?.toISOString(),
      featureFlags: normalizeUserFeatureFlags((user.featureFlags || {}) as Partial<Record<UserFeatureKey, boolean>>)
    };
    return dto as UserDto;
  }

  toMeDto(user: UserDocument): MeDto {
    const dto = {
      user: this.toUserDto(user)
    };
    return dto;
  }

  async updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, { passwordHash }).exec();
  }

  async updateLastLogin(userId: string, date: Date = new Date()): Promise<void> {
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, { lastLoginAt: date }).exec();
  }

  async clearPasswordReset(userId: string): Promise<void> {
    await this.userModel
      .updateOne(
        { _id: new Types.ObjectId(userId) },
        {
          $unset: {
            resetTokenHash: '',
            resetTokenExpiresAt: '',
            resetCodeHash: '',
            resetCodeExpiresAt: ''
          }
        }
      )
      .exec();
  }

  async findByResetTokenHash(hash: string): Promise<UserDocument | null> {
    return this.userModel.findOne({ resetTokenHash: hash }).exec();
  }
}
