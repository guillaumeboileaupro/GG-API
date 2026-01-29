import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Membership, MembershipDocument } from './schemas/membership.schema';
import { GroupsService } from '../groups/groups.service';

@Injectable()
export class MembershipsService {
  constructor(
    @InjectModel(Membership.name) private readonly membershipModel: Model<MembershipDocument>,
    @Inject(forwardRef(() => GroupsService))
    private readonly groupsService: GroupsService
  ) {}

  async listByUser(userId: string): Promise<MembershipDocument[]> {
    return this.membershipModel.find({ userId: new Types.ObjectId(userId) }).exec();
  }

  async addOwnerMembership(userId: string, groupId: string): Promise<void> {
    await this.membershipModel.create({
      userId: new Types.ObjectId(userId),
      groupId: new Types.ObjectId(groupId),
      role: 'manager'
    });
  }

  async addMember(
    currentUser: { userId: string; role: string },
    groupId: string,
    userId: string,
    role: string
  ) {
    await this.ensureCanManage(currentUser, groupId);
    const group = await this.groupsService.findById(groupId);
    if (!group) throw new NotFoundException('Group not found');

    const newRole = this.normalizeRole(role);
    return this.membershipModel.create({
      groupId: new Types.ObjectId(groupId),
      userId: new Types.ObjectId(userId),
      role: newRole
    });
  }

  async updateRole(
    currentUser: { userId: string; role: string },
    membershipId: string,
    role: string
  ): Promise<MembershipDocument> {
    const membership = await this.membershipModel.findById(new Types.ObjectId(membershipId)).exec();
    if (!membership) throw new NotFoundException('Membership not found');

    await this.ensureCanManage(currentUser, membership.groupId.toString());

    membership.role = this.normalizeRole(role);
    return membership.save();
  }

  async remove(
    currentUser: { userId: string; role: string },
    membershipId: string
  ): Promise<void> {
    const membership = await this.membershipModel.findById(new Types.ObjectId(membershipId)).exec();
    if (!membership) throw new NotFoundException('Membership not found');

    await this.ensureCanManage(currentUser, membership.groupId.toString());
    await membership.deleteOne();
  }

  private async ensureCanManage(currentUser: { userId: string; role: string }, groupId: string) {
    if (currentUser.role === 'admin') return;

    const membership = await this.membershipModel.findOne({
      groupId: new Types.ObjectId(groupId),
      userId: new Types.ObjectId(currentUser.userId)
    });

    if (!membership || membership.role !== 'manager') {
      throw new ForbiddenException('Insufficient permissions');
    }
  }

  private normalizeRole(role: string): 'member' | 'manager' {
    if (role !== 'member' && role !== 'manager') {
      throw new BadRequestException('Invalid role');
    }
    return role as 'member' | 'manager';
  }
}
