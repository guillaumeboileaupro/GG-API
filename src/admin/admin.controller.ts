import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AdminOnlyGuard } from '../common/admin.guard';
import { AdminUsersService } from './admin-users.service';
import { AdminGroupsService } from './admin-groups.service';
import { AclRulesService } from './acl-rules.service';
import { AdminUserCreateDto, AdminUserUpdateDto } from './dto/admin-user.dto';
import { AdminGroupCreateDto, AdminGroupUpdateDto, AdminGroupMembersDto } from './dto/admin-group.dto';
import { AdminAclCreateDto, AdminAclUpdateDto } from './dto/admin-acl.dto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Group, GroupDocument } from '../groups/schemas/group.schema';
import { AclRule, AclRuleDocument } from './schemas/acl-rule.schema';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminOnlyGuard)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly groups: AdminGroupsService,
    private readonly acl: AclRulesService,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Group.name) private readonly groupModel: Model<GroupDocument>,
    @InjectModel(AclRule.name) private readonly aclModel: Model<AclRuleDocument>
  ) {}

  @Get('stats')
  async stats() {
    const [usersCount, groupsCount, rulesCount] = await Promise.all([
      this.userModel.countDocuments().exec(),
      this.groupModel.countDocuments().exec(),
      this.aclModel.countDocuments().exec()
    ]);
    return { usersCount, groupsCount, rulesCount };
  }

  // Users
  @Get('users')
  async listUsers() {
    return this.users.list();
  }

  @Post('users')
  async createUser(@Body() body: AdminUserCreateDto) {
    return this.users.create(body);
  }

  @Patch('users/:id')
  async updateUser(@Param('id') id: string, @Body() body: AdminUserUpdateDto) {
    return this.users.update(id, body);
  }

  @Post('users/:id/reset-password')
  async resetPassword(@Param('id') id: string) {
    return this.users.resetPassword(id);
  }

  @Post('users/:id/toggle-active')
  async toggleActive(@Param('id') id: string) {
    return this.users.toggleActive(id);
  }

  @Delete('users/:id')
  async deleteUser(@Param('id') id: string) {
    await this.users.remove(id);
    return { ok: true };
  }

  // Groups
  @Get('groups')
  async listGroups() {
    return this.groups.list();
  }

  @Post('groups')
  async createGroup(@CurrentUser() user: { userId: string }, @Body() body: AdminGroupCreateDto) {
    return this.groups.create(user.userId, body);
  }

  @Patch('groups/:id')
  async updateGroup(@Param('id') id: string, @Body() body: AdminGroupUpdateDto) {
    return this.groups.update(id, body);
  }

  @Post('groups/:id/members')
  async updateGroupMembers(@Param('id') id: string, @Body() body: AdminGroupMembersDto) {
    return this.groups.updateMembers(id, body);
  }

  @Delete('groups/:id')
  async deleteGroup(@Param('id') id: string) {
    await this.groups.remove(id);
    return { ok: true };
  }

  // ACL
  @Get('acl')
  async listAcl() {
    const rules = await this.acl.list();
    return rules.map((rule) => this.toAclDto(rule));
  }

  @Post('acl')
  async createAcl(@Body() body: AdminAclCreateDto) {
    const created = await this.acl.create(body);
    return this.toAclDto(created);
  }

  @Patch('acl/:id')
  async updateAcl(@Param('id') id: string, @Body() body: AdminAclUpdateDto) {
    const updated = await this.acl.update(id, body);
    return this.toAclDto(updated);
  }

  @Delete('acl/:id')
  async deleteAcl(@Param('id') id: string) {
    await this.acl.remove(id);
    return { ok: true };
  }

  private toAclDto(rule: AclRuleDocument) {
    return {
      id: rule._id.toString(),
      targetType: rule.targetType,
      targetId: rule.targetId ?? null,
      subjectType: rule.subjectType,
      subjectId: rule.subjectId,
      permission: rule.permission,
      createdAt: rule.createdAt?.toISOString()
    };
  }
}
