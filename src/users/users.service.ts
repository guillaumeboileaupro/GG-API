import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { MeDto, UpdateProfileRequestDto, UserDto } from 'personal-cloud-shared';
import { User, UserDocument } from './schemas/user.schema';

interface CreateUserInput {
  email: string;
  passwordHash: string;
  displayName: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  role?: 'user' | 'admin';
}

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly userModel: Model<UserDocument>) {}

  async create(input: CreateUserInput): Promise<UserDocument> {
    const created = new this.userModel({
      email: input.email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
      role: input.role ?? 'user'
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

  async updateProfile(userId: string, body: UpdateProfileRequestDto): Promise<UserDto> {
    const user = await this.findById(userId);

    if (body.displayName !== undefined) user.displayName = body.displayName;
    if (body.avatarUrl !== undefined) user.avatarUrl = body.avatarUrl;

    const saved = await user.save();
    return this.toUserDto(saved);
  }

  toUserDto(user: UserDocument): UserDto {
    const dto = {
      id: user._id.toString(),
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      role: user.role
    };
    return dto as unknown as UserDto;
  }

  toMeDto(user: UserDocument): MeDto {
    const dto = {
      user: this.toUserDto(user)
    };
    return dto as unknown as MeDto;
  }

  async updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, { passwordHash }).exec();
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
