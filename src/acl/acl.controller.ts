import { Body, Controller, Delete, Get, Param, Post, UseGuards, ForbiddenException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AclEntryDto,
  AclSubjectType,
  Permission,
  ResourceType
} from 'personal-cloud-shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AclService } from './acl.service';

@ApiTags('acl')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('acl')
export class AclController {
  constructor(private readonly aclService: AclService) {}

  @Post()
  async create(
    @CurrentUser() user: { userId: string; role: string },
    @Body()
    body: {
      resourceType: ResourceType;
      resourceId: string;
      subjectType: AclSubjectType;
      subjectId?: string;
      permission: Permission;
    }
  ): Promise<AclEntryDto> {
    if (user.role !== 'admin') {
      throw new ForbiddenException('Admin only');
    }
    return this.aclService.create(user.userId, body);
  }

  @Get(':resourceType/:resourceId')
  async list(
    @CurrentUser() user: { role: string },
    @Param('resourceType') resourceType: string,
    @Param('resourceId') resourceId: string
  ): Promise<AclEntryDto[]> {
    if (user.role !== 'admin') {
      throw new ForbiddenException('Admin only');
    }
    return this.aclService.list(resourceType as ResourceType, resourceId);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: { role: string }, @Param('id') id: string) {
    if (user.role !== 'admin') {
      throw new ForbiddenException('Admin only');
    }
    return this.aclService.delete(id);
  }
}
