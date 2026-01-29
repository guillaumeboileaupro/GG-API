import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomUUID } from 'crypto';
import { Photo, PhotoDocument } from '../photos/schemas/photo.schema';
import { Share, ShareDocument } from './schemas/share.schema';
import { DriveService } from '../drive/drive.service';

@Injectable()
export class SharesService {
  constructor(
    @InjectModel(Share.name) private readonly shareModel: Model<ShareDocument>,
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>,
    private readonly driveService: DriveService
  ) {}

  async createPhotoShare(ownerId: string, photoId: string, isPublic: boolean) {
    return this.createShare(ownerId, 'photo', photoId, isPublic);
  }

  async createShare(ownerId: string, targetType: 'file' | 'photo', targetId: string, isPublic: boolean) {
    if (!isPublic) {
      throw new BadRequestException('Public share required');
    }
    if (targetType === 'photo') {
      const photo = await this.photoModel
        .findOne({
          _id: new Types.ObjectId(targetId),
          ownerId: new Types.ObjectId(ownerId),
          isDeleted: { $ne: true }
        })
        .exec();
      if (!photo) throw new NotFoundException('Photo not found');
    }
    if (targetType === 'file') {
      await this.driveService.findOwnedById(ownerId, targetId);
    }

    const created = new this.shareModel({
      token: randomUUID(),
      ownerId: new Types.ObjectId(ownerId),
      targetType,
      targetId: new Types.ObjectId(targetId),
      isPublic: true
    });
    const saved = await created.save();
    return {
      id: saved._id.toString(),
      token: saved.token
    };
  }

  async resolvePublicShare(token: string) {
    const share = await this.shareModel.findOne({ token, isPublic: true }).exec();
    if (!share) throw new NotFoundException('Share not found');
    if (share.targetType === 'photo') {
      const photo = await this.photoModel.findOne({ _id: share.targetId, isDeleted: { $ne: true } }).exec();
      if (!photo) throw new NotFoundException('Photo not found');
      const file =
        photo.originalName && photo.size
          ? null
          : await this.driveService.findOwnedById(share.ownerId.toString(), photo.fileId.toString());
      return {
        type: 'file',
        file: {
          id: photo._id.toString(),
          name: photo.originalName || file?.name || photo.filename,
          size: photo.size || file?.size || 0,
          downloadUrl: `/shares/${share.token}/file`
        }
      };
    }
    const driveFile = await this.driveService.findOwnedById(share.ownerId.toString(), share.targetId.toString());
    return {
      type: 'file',
      file: {
        id: driveFile._id.toString(),
        name: driveFile.name,
        size: driveFile.size || 0,
        downloadUrl: `/shares/${share.token}/file`
      }
    };
  }

  async getSharedFile(token: string): Promise<{ filePath: string; mimeType: string }> {
    const share = await this.shareModel.findOne({ token, isPublic: true }).exec();
    if (!share) throw new NotFoundException('Share not found');
    if (share.targetType === 'photo') {
      const photo = await this.photoModel.findOne({ _id: share.targetId, isDeleted: { $ne: true } }).exec();
      if (!photo) throw new NotFoundException('Photo not found');
      if (photo.path && photo.mimeType) {
        return { filePath: photo.path, mimeType: photo.mimeType };
      }
      const file = await this.driveService.findOwnedById(share.ownerId.toString(), photo.fileId.toString());
      return { filePath: file.storageKey, mimeType: file.mimeType };
    }
    const file = await this.driveService.findOwnedById(share.ownerId.toString(), share.targetId.toString());
    return { filePath: file.storageKey, mimeType: file.mimeType };
  }
}
