import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { GroupDto } from 'personal-cloud-shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { GroupsService } from './groups.service';
import { MembershipsService } from '../memberships/memberships.service';
import { AddMemberDto } from './dto/add-member.dto';
import { CreateGroupDto } from './dto/group.dto';

@ApiTags('groups')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('groups')
export class GroupsController {
  constructor(
    private readonly groupsService: GroupsService,
    private readonly membershipsService: MembershipsService
  ) {}

  @Post()
  async create(
    @CurrentUser() user: { userId: string },
    @Body() body: CreateGroupDto
  ): Promise<GroupDto> {
    return this.groupsService.create(user.userId, body);
  }

  @Get()
  async list(@CurrentUser() user: { userId: string }): Promise<GroupDto[]> {
    return this.groupsService.listForUser(user.userId);
  }

  @Post(':id/members')
  async addMember(
    @CurrentUser() user: { userId: string; role: string },
    @Param('id') groupId: string,
    @Body() body: AddMemberDto
  ) {
    return this.membershipsService.addMember(user, groupId, body.userId, body.role);
  }
}
