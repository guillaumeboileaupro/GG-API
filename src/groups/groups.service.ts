import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CreateGroupRequestDto, GroupDto } from 'personal-cloud-shared';
import { MembershipsService } from '../memberships/memberships.service';
import { Group, GroupDocument } from './schemas/group.schema';

@Injectable()
export class GroupsService {
  constructor(
    @InjectModel(Group.name) private readonly groupModel: Model<GroupDocument>,
    @Inject(forwardRef(() => MembershipsService))
    private readonly membershipsService: MembershipsService
  ) {}

  async create(ownerId: string, body: CreateGroupRequestDto): Promise<GroupDto> {
    const created = new this.groupModel({
      ownerId: new Types.ObjectId(ownerId),
      name: body.name,
      description: body.description
    });
    const saved = await created.save();
    await this.membershipsService.addOwnerMembership(ownerId, saved._id.toString());
    return this.toGroupDto(saved);
  }

  async listForUser(userId: string): Promise<GroupDto[]> {
    const memberships = await this.membershipsService.listByUser(userId);
    const groupIds = memberships.map((m) => m.groupId);
    if (groupIds.length === 0) return [];

    const groups = await this.groupModel
      .find({ _id: { $in: groupIds } })
      .sort({ createdAt: -1 })
      .exec();

    return groups.map((group) => this.toGroupDto(group));
  }

  async findById(groupId: string): Promise<GroupDocument | null> {
    return this.groupModel.findById(new Types.ObjectId(groupId)).exec();
  }

  toGroupDto(group: GroupDocument): GroupDto {
    const dto = {
      id: group._id.toString(),
      ownerId: group.ownerId.toString(),
      name: group.name,
      description: group.description,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt
    };
    return dto as unknown as GroupDto;
  }
}
