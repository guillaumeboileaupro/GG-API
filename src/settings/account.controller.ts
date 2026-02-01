import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UsersService } from '../users/users.service';
import { UpdateProfileDto } from '../users/dto/update-profile.dto';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { FileItem, FileDocument } from '../drive/schemas/file.schema';
import { ExportService } from './export.service';
import { AccountService } from './account.service';
import { DeleteAccountDto } from './dto/security.dto';
import { SetAvatarDto } from './dto/account.dto';

@ApiTags('account')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class AccountController {
  constructor(
    private readonly usersService: UsersService,
    private readonly exportService: ExportService,
    private readonly accountService: AccountService,
    @InjectModel(FileItem.name) private readonly fileModel: Model<FileDocument>
  ) {}

  @Get('me')
  async getMe(@CurrentUser() user: { userId: string }) {
    const me = await this.usersService.findById(user.userId);
    return {
      id: me._id.toString(),
      email: me.email,
      displayName: me.displayName,
      firstName: me.firstName,
      lastName: me.lastName,
      username: me.username,
      bio: me.bio,
      avatarUrl: me.avatarUrl,
      avatarAssetId: me.avatarAssetId,
      createdAt: me.createdAt,
      lastLoginAt: me.lastLoginAt
    };
  }

  @Patch('me')
  async updateProfile(@CurrentUser() user: { userId: string }, @Body() body: UpdateProfileDto) {
    return this.usersService.updateProfile(user.userId, body);
  }

  @Post('me/avatar')
  async setAvatar(@CurrentUser() user: { userId: string }, @Body() body: SetAvatarDto) {
    const asset = await this.fileModel
      .findOne({
        _id: new Types.ObjectId(body.avatarAssetId),
        ownerId: new Types.ObjectId(user.userId),
        isFolder: false,
        deletedAt: { $exists: false }
      })
      .exec();
    if (!asset) {
      throw new ForbiddenException('Avatar asset not owned');
    }
    return this.usersService.updateProfile(user.userId, { avatarAssetId: body.avatarAssetId });
  }

  @Post('account/export')
  async exportAccount(@CurrentUser() user: { userId: string }) {
    return this.exportService.buildExportBundle(user.userId);
  }

  @Delete('account')
  async deleteAccount(@CurrentUser() user: { userId: string }, @Body() body: DeleteAccountDto) {
    if (body.confirm !== 'DELETE') {
      throw new BadRequestException('Invalid confirmation');
    }
    await this.fileModel.updateMany({ ownerId: new Types.ObjectId(user.userId) }, { deletedAt: new Date() }).exec();
    return this.accountService.hardDeleteAccount(user.userId);
  }
}
