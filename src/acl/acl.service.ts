import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AclEntryDto, AclSubjectType, Permission, ResourceType } from 'personal-cloud-shared';
import { AclEntry, AclDocument } from './schemas/acl.schema';

@Injectable()
export class AclService {
  constructor(@InjectModel(AclEntry.name) private readonly aclModel: Model<AclDocument>) {}

  async create(
    userId: string,
    body: {
      resourceType: ResourceType;
      resourceId: string;
      subjectType: AclSubjectType;
      subjectId?: string;
      permission: Permission;
    }
  ): Promise<AclEntryDto> {
    const created = new this.aclModel({
      resourceType: body.resourceType,
      resourceId: body.resourceId,
      subjectType: body.subjectType,
      subjectId: body.subjectId,
      permission: body.permission,
      createdBy: new Types.ObjectId(userId)
    });
    const saved = await created.save();
    return this.toDto(saved);
  }

  async list(resourceType: ResourceType, resourceId: string): Promise<AclEntryDto[]> {
    const entries = await this.aclModel.find({ resourceType, resourceId }).exec();
    return entries.map((entry) => this.toDto(entry));
  }

  async delete(id: string): Promise<void> {
    const entry = await this.aclModel.findById(new Types.ObjectId(id)).exec();
    if (!entry) throw new NotFoundException('ACL entry not found');
    await entry.deleteOne();
  }

  async hasPermission(
    userId: string,
    permission: Permission,
    resourceType: ResourceType,
    resourceId: string
  ): Promise<boolean> {
    const entry = await this.aclModel
      .findOne({
        resourceType,
        resourceId,
        permission,
        $or: [{ subjectType: 'user', subjectId: userId }, { subjectType: 'public' }]
      })
      .exec();

    return !!entry;
  }

  private toDto(entry: AclDocument): AclEntryDto {
    return {
      id: entry._id.toString(),
      resourceType: entry.resourceType as ResourceType,
      resourceId: entry.resourceId,
      subjectType: entry.subjectType as AclSubjectType,
      subjectId: entry.subjectId,
      permission: entry.permission as Permission,
      createdAt: entry.createdAt?.toISOString()
    };
  }
}
