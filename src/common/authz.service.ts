import { Injectable } from '@nestjs/common';
import { Permission, ResourceType } from 'personal-cloud-shared';
import { AclService } from '../acl/acl.service';

@Injectable()
export class AuthorizationService {
  constructor(private readonly aclService: AclService) {}

  async can(
    user: { userId: string; role: string },
    permission: Permission,
    resourceType: ResourceType,
    resourceId: string
  ): Promise<boolean> {
    if (user.role === 'admin') {
      return true;
    }
    return this.aclService.hasPermission(user.userId, permission, resourceType, resourceId);
  }
}
