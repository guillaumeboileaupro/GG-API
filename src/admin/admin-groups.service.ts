import { ConflictException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Group, GroupDocument } from '../groups/schemas/group.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { AclRule, AclRuleDocument } from './schemas/acl-rule.schema';

type AdminGroupDto = {
  id: string;
  name: string;
  description?: string;
  memberUserIds: string[];
  createdAt?: Date;
};

@Injectable()
export class AdminGroupsService {
  constructor(
    @InjectModel(Group.name) private readonly groupModel: Model<GroupDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(AclRule.name) private readonly aclModel: Model<AclRuleDocument>
  ) {}

  async list(): Promise<AdminGroupDto[]> {
    const groups = await this.groupModel.find().sort({ createdAt: -1 }).exec();
    return groups.map((group) => this.toDto(group));
  }

  async create(ownerId: string, payload: { name: string; description?: string }): Promise<AdminGroupDto> {
    const name = payload.name.trim();
    const existing = await this.groupModel.findOne({ name }).exec();
    if (existing) throw new ConflictException('Group name already exists');

    const created = new this.groupModel({
      ownerId: new Types.ObjectId(ownerId),
      name,
      description: payload.description,
      memberUserIds: []
    });
    const saved = await created.save();
    return this.toDto(saved);
  }

  async update(id: string, payload: { name?: string; description?: string }): Promise<AdminGroupDto> {
    const group = await this.groupModel.findById(new Types.ObjectId(id)).exec();
    if (!group) throw new NotFoundException('Group not found');

    if (payload.name !== undefined) {
      const name = payload.name.trim();
      const existing = await this.groupModel.findOne({ name, _id: { $ne: group._id } }).exec();
      if (existing) throw new ConflictException('Group name already exists');
      group.name = name;
    }
    if (payload.description !== undefined) {
      group.description = payload.description;
    }

    const saved = await group.save();
    return this.toDto(saved);
  }

  async updateMembers(id: string, payload: { add?: string[]; remove?: string[] }): Promise<AdminGroupDto> {
    const group = await this.groupModel.findById(new Types.ObjectId(id)).exec();
    if (!group) throw new NotFoundException('Group not found');

    const addIds = this.normalizeIds(payload.add);
    const removeIds = this.normalizeIds(payload.remove);

    if (!addIds.length && !removeIds.length) {
      return this.toDto(group);
    }

    const members = new Set((group.memberUserIds || []).map((uid) => uid.toString()));
    addIds.forEach((idToAdd) => members.add(idToAdd));
    removeIds.forEach((idToRemove) => members.delete(idToRemove));

    group.memberUserIds = Array.from(members).map((idValue) => new Types.ObjectId(idValue));
    const saved = await group.save();

    if (addIds.length) {
      await this.userModel.updateMany(
        { _id: { $in: addIds } },
        { $addToSet: { groupIds: group._id } }
      );
    }
    if (removeIds.length) {
      await this.userModel.updateMany(
        { _id: { $in: removeIds } },
        { $pull: { groupIds: group._id } }
      );
    }

    return this.toDto(saved);
  }

  async remove(id: string): Promise<void> {
    const group = await this.groupModel.findById(new Types.ObjectId(id)).exec();
    if (!group) throw new NotFoundException('Group not found');

    if ((group.memberUserIds || []).length) {
      throw new BadRequestException('Group has members');
    }
    const aclUse = await this.aclModel.findOne({ subjectType: 'group', subjectId: group._id.toString() }).exec();
    if (aclUse) {
      throw new BadRequestException('Group is used in ACL');
    }

    await this.userModel.updateMany({ groupIds: group._id }, { $pull: { groupIds: group._id } });
    await group.deleteOne();
  }

  private toDto(group: GroupDocument): AdminGroupDto {
    return {
      id: group._id.toString(),
      name: group.name,
      description: group.description,
      memberUserIds: (group.memberUserIds || []).map((uid) => uid.toString()),
      createdAt: group.createdAt
    };
  }

  private normalizeIds(values?: string[]): string[] {
    if (!values?.length) return [];
    return values
      .map((id) => {
        try {
          return new Types.ObjectId(id).toString();
        } catch {
          return '';
        }
      })
      .filter(Boolean);
  }
}
