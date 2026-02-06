import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'crypto';
import { createReadStream, existsSync, mkdirSync, promises as fs } from 'fs';
import sharp from 'sharp';
import { Share, ShareDocument } from './schemas/share.schema';
import { CreateShareDto, ShareTargetType } from './dto/create-share.dto';
import { PatchShareDto } from './dto/patch-share.dto';
import { FileItem, FileDocument } from '../drive/schemas/file.schema';
import { Note, NoteDocument } from '../notes/schemas/note.schema';
import { Photo, PhotoDocument } from '../photos/schemas/photo.schema';
import { CalendarEvent, CalendarEventDocument } from '../calendar/schemas/calendar-event.schema';
import { Album, AlbumDocument } from '../albums/schemas/album.schema';
import { AlbumImage, AlbumImageDocument } from '../albums/schemas/album-image.schema';
import { resolveStoragePath, resolveThumbnailPath, resolveThumbnailsDir } from '../common/storage-path';

type SharedFilePayload = {
  name: string;
  mimeType: string;
  size: number;
  downloadUrl: string;
};

type SharedFolderPayload = {
  name: string;
  items: { id: string; name: string; isFolder: boolean; size?: number }[];
};

type SharedImagePayload = {
  name: string;
  mimeType: string;
  size: number;
  imageUrl: string;
};

type SharedNotePayload = {
  title: string;
  content: string;
  contentType?: string;
  updatedAt?: string;
};

type SharedCalendarPayload = {
  title: string;
  description?: string;
  startAt: string;
  endAt: string;
  allDay?: boolean;
  location?: string;
};

type ShareListItem = {
  id: string;
  token: string;
  targetType: ShareTargetType;
  targetId: string;
  targetName?: string;
  expiresAt?: string | null;
  revokedAt?: string | null;
  createdAt?: string;
};

type SharedAlbumPayload = {
  name: string;
  description?: string;
  images: { id: string; name: string; thumbnailUrl: string; imageUrl: string }[];
};

@Injectable()
export class SharesService {
  constructor(
    @InjectModel(Share.name) private readonly shareModel: Model<ShareDocument>,
    @InjectModel(FileItem.name) private readonly fileModel: Model<FileDocument>,
    @InjectModel(Note.name) private readonly noteModel: Model<NoteDocument>,
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>,
    @InjectModel(CalendarEvent.name) private readonly eventModel: Model<CalendarEventDocument>,
    @InjectModel(Album.name) private readonly albumModel: Model<AlbumDocument>,
    @InjectModel(AlbumImage.name) private readonly albumImageModel: Model<AlbumImageDocument>
  ) {}

  async ensureShare(ownerUserId: string, body: CreateShareDto) {
    await this.assertTargetOwned(ownerUserId, body.targetType, body.targetId);
    let share = await this.shareModel.findOne({ targetType: body.targetType, targetId: body.targetId }).exec();
    if (!share) {
      try {
        share = await this.createShare(body);
      } catch (error) {
        const err = error as { code?: number };
        if (err?.code === 11000) {
          share = await this.shareModel.findOne({ targetType: body.targetType, targetId: body.targetId }).exec();
        } else {
          throw error;
        }
      }
    }
    if (!share) {
      throw new NotFoundException('Share not found');
    }
    return this.toShareDto(share);
  }

  async updateShare(ownerUserId: string, id: string, body: PatchShareDto) {
    const share = await this.shareModel.findById(id).exec();
    if (!share) throw new NotFoundException('Share not found');
    await this.assertTargetOwned(ownerUserId, share.targetType, share.targetId);
    if (body.expiresAt !== undefined) {
      share.expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
    }
    await share.save();
    return this.toShareDto(share);
  }

  async listShares(ownerUserId: string): Promise<ShareListItem[]> {
    const shares = await this.shareModel.find().sort({ createdAt: -1 }).exec();
    if (!shares.length) return [];
    const owner = new Types.ObjectId(ownerUserId);
    const results: ShareListItem[] = [];
    for (const share of shares) {
      const targetName = await this.resolveTargetName(owner, share);
      if (targetName === null) continue;
      results.push({
        id: share._id.toString(),
        token: share.token,
        targetType: share.targetType,
        targetId: share.targetId,
        targetName: targetName || undefined,
        expiresAt: share.expiresAt?.toISOString() ?? null,
        revokedAt: share.revokedAt?.toISOString() ?? null,
        createdAt: share.createdAt?.toISOString()
      });
    }
    return results;
  }

  async revokeShare(ownerUserId: string, id: string) {
    const share = await this.shareModel.findById(id).exec();
    if (!share) throw new NotFoundException('Share not found');
    await this.assertTargetOwned(ownerUserId, share.targetType, share.targetId);
    share.revokedAt = new Date();
    await share.save();
    return { ok: true };
  }

  async reactivateShare(ownerUserId: string, id: string) {
    const share = await this.shareModel.findById(id).exec();
    if (!share) throw new NotFoundException('Share not found');
    await this.assertTargetOwned(ownerUserId, share.targetType, share.targetId);
    share.token = await this.generateUniqueToken();
    share.revokedAt = null;
    share.expiresAt = null;
    await share.save();
    return this.toShareDto(share);
  }

  async resolvePublicShare(token: string) {
    const share = await this.getShareByToken(token);
    this.assertShareActive(share);

    if (share.targetType === ShareTargetType.Note) {
      const note = await this.noteModel
        .findOne({ _id: this.toObjectId(share.targetId, 'note'), deletedAt: null })
        .exec();
      if (!note) throw new NotFoundException('Note not found');
      const payload: SharedNotePayload = {
        title: note.title,
        content: note.content,
        contentType: note.contentType,
        updatedAt: note.updatedAt?.toISOString()
      };
      return { targetType: ShareTargetType.Note, target: payload };
    }

    if (share.targetType === ShareTargetType.File) {
      const file = await this.fileModel
        .findOne({ _id: this.toObjectId(share.targetId, 'file'), isFolder: false, deletedAt: null })
        .exec();
      if (!file) throw new NotFoundException('File not found');
      const payload: SharedFilePayload = {
        name: file.name,
        mimeType: file.mimeType,
        size: file.size ?? 0,
        downloadUrl: `/s/${share.token}/download`
      };
      return { targetType: ShareTargetType.File, target: payload };
    }

    if (share.targetType === ShareTargetType.Folder) {
      const folder = await this.fileModel
        .findOne({ _id: this.toObjectId(share.targetId, 'folder'), isFolder: true, deletedAt: null })
        .exec();
      if (!folder) throw new NotFoundException('Folder not found');
      if (this.isPhysicalFolder(folder)) {
        const payload = await this.buildPhysicalFolderPayload(folder);
        return { targetType: ShareTargetType.Folder, target: payload };
      }
      const items = await this.fileModel
        .find({ folderId: folder._id, deletedAt: null })
        .sort({ isFolder: -1, name: 1 })
        .limit(200)
        .exec();
      const payload: SharedFolderPayload = {
        name: folder.name,
        items: items.map((item) => ({
          id: item._id.toString(),
          name: item.name,
          isFolder: item.isFolder,
          size: item.isFolder ? undefined : item.size ?? 0
        }))
      };
      return { targetType: ShareTargetType.Folder, target: payload };
    }

    if (share.targetType === ShareTargetType.Image) {
      const photo = await this.photoModel
        .findOne({ _id: this.toObjectId(share.targetId, 'image'), isDeleted: { $ne: true } })
        .exec();
      if (!photo) throw new NotFoundException('Image not found');
      const file = await this.fileModel
        .findOne({ _id: photo.fileId, deletedAt: null })
        .exec();
      if (!file) throw new NotFoundException('Image not found');
      const payload: SharedImagePayload = {
        name: photo.originalName || file.name,
        mimeType: file.mimeType,
        size: file.size ?? 0,
        imageUrl: `/s/${share.token}/image`
      };
      return { targetType: ShareTargetType.Image, target: payload };
    }

    if (share.targetType === ShareTargetType.Calendar) {
      const event = await this.eventModel
        .findOne({ _id: this.toObjectId(share.targetId, 'calendar') })
        .exec();
      if (!event) throw new NotFoundException('Event not found');
      const payload: SharedCalendarPayload = {
        title: event.title,
        description: event.description,
        startAt: event.startAt.toISOString(),
        endAt: event.endAt.toISOString(),
        allDay: event.allDay,
        location: event.location
      };
      return { targetType: ShareTargetType.Calendar, target: payload };
    }

    if (share.targetType === ShareTargetType.Album) {
      const album = await this.albumModel
        .findOne({ _id: this.toObjectId(share.targetId, 'album') })
        .exec();
      if (!album) throw new NotFoundException('Album not found');
      const images = await this.albumImageModel
        .find({ albumId: album._id })
        .sort({ order: 1, createdAt: 1 })
        .exec();
      const photoIds = images.map((image) => image.imageId);
      const photos = photoIds.length
        ? await this.photoModel
            .find({ _id: { $in: photoIds }, isDeleted: { $ne: true } })
            .exec()
        : [];
      const photoMap = new Map(photos.map((photo) => [photo._id.toString(), photo]));
      const payload: SharedAlbumPayload = {
        name: album.name,
        description: album.description || undefined,
        images: images
          .map((image) => {
            const photo = photoMap.get(image.imageId.toString());
            if (!photo) return null;
            const id = image.imageId.toString();
            return {
              id,
              name: photo.originalName || photo.filename || '',
              thumbnailUrl: `/s/${share.token}/album/${id}/thumbnail`,
              imageUrl: `/s/${share.token}/album/${id}/image`
            };
          })
          .filter((item): item is { id: string; name: string; thumbnailUrl: string; imageUrl: string } =>
            Boolean(item)
          )
      };
      return { targetType: ShareTargetType.Album, target: payload };
    }

    throw new NotFoundException('Share target not supported');
  }

  async getSharedFileDownload(token: string) {
    const share = await this.getShareByToken(token);
    this.assertShareActive(share);
    if (share.targetType !== ShareTargetType.File) {
      throw new NotFoundException('File not shared');
    }
    const file = await this.fileModel
      .findOne({ _id: this.toObjectId(share.targetId, 'file'), isFolder: false, deletedAt: null })
      .exec();
    if (!file) throw new NotFoundException('File not found');
    return { file, filename: file.name };
  }

  async getSharedImage(token: string) {
    const share = await this.getShareByToken(token);
    this.assertShareActive(share);
    if (share.targetType !== ShareTargetType.Image) {
      throw new NotFoundException('Image not shared');
    }
    const photo = await this.photoModel
      .findOne({ _id: this.toObjectId(share.targetId, 'image'), isDeleted: { $ne: true } })
      .exec();
    if (!photo) throw new NotFoundException('Image not found');
    const file = await this.fileModel
      .findOne({ _id: photo.fileId, deletedAt: null })
      .exec();
    if (!file) throw new NotFoundException('Image not found');
    return { file, filename: photo.originalName || file.name };
  }

  async getSharedAlbumImage(token: string, imageId: string) {
    const { file, filename } = await this.getSharedAlbumAsset(token, imageId);
    return { file, filename };
  }

  async getSharedAlbumThumbnailStream(token: string, imageId: string) {
    const { file } = await this.getSharedAlbumAsset(token, imageId);
    const thumbnailPath = resolveThumbnailPath(file._id.toString(), file.volumeId);
    try {
      await fs.access(thumbnailPath);
    } catch {
      const filePath = resolveStoragePath(file.storageKey, file.volumeId);
      const thumbnailsDir = resolveThumbnailsDir(file.volumeId);
      if (!existsSync(thumbnailsDir)) {
        mkdirSync(thumbnailsDir, { recursive: true });
      }
      await sharp(filePath)
        .resize({ width: 640, height: 640, fit: 'inside' })
        .jpeg({ quality: 82 })
        .toFile(thumbnailPath);
    }
    return createReadStream(thumbnailPath);
  }

  private isPhysicalFolder(folder: FileDocument): boolean {
    if (!folder.isFolder) return false;
    if (!folder.storageKey) return false;
    if (!folder.volumeId) return false;
    if (folder.storageKey.startsWith('folders/')) return false;
    return true;
  }

  private async buildPhysicalFolderPayload(folder: FileDocument): Promise<SharedFolderPayload> {
    const fullPath = resolveStoragePath(folder.storageKey, folder.volumeId);
    let entries;
    try {
      entries = await fs.readdir(fullPath, { withFileTypes: true });
    } catch {
      throw new NotFoundException('Folder not found');
    }

    const items: { id: string; name: string; isFolder: boolean; size?: number }[] = [];
    for (const entry of entries) {
      if (items.length >= 200) break;
      if (entry.isSymbolicLink()) continue;
      if (!entry.isDirectory() && !entry.isFile()) continue;
      let size: number | undefined;
      if (entry.isFile()) {
        try {
          const entryPath = folder.storageKey ? `${folder.storageKey}/${entry.name}` : entry.name;
          const stats = await fs.stat(resolveStoragePath(entryPath, folder.volumeId));
          size = stats.size;
        } catch {
          size = undefined;
        }
      }
      items.push({
        id: entry.name,
        name: entry.name,
        isFolder: entry.isDirectory(),
        size
      });
    }

    items.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return { name: folder.name, items };
  }

  private async createShare(body: CreateShareDto) {
    const created = new this.shareModel({
      token: await this.generateUniqueToken(),
      targetType: body.targetType,
      targetId: body.targetId,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      revokedAt: null
    });
    return created.save();
  }

  private async generateUniqueToken() {
    for (let i = 0; i < 5; i += 1) {
      const token = this.generateToken();
      const exists = await this.shareModel.exists({ token });
      if (!exists) return token;
    }
    throw new BadRequestException('Unable to generate token');
  }

  private generateToken() {
    return randomBytes(24).toString('base64url');
  }

  private async getShareByToken(token: string) {
    const share = await this.shareModel.findOne({ token }).exec();
    if (!share) throw new NotFoundException('Share not found');
    return share;
  }

  private assertShareActive(share: ShareDocument) {
    if (share.revokedAt) {
      throw new GoneException({ code: 'revoked', message: 'Share revoked' });
    }
    if (share.expiresAt && share.expiresAt <= new Date()) {
      throw new GoneException({ code: 'expired', message: 'Share expired' });
    }
  }

  private async assertTargetOwned(ownerUserId: string, targetType: ShareTargetType, targetId: string) {
    const owner = new Types.ObjectId(ownerUserId);
    if (targetType === ShareTargetType.Note) {
      const note = await this.noteModel
        .findOne({ _id: this.toObjectId(targetId, 'note'), userId: owner, deletedAt: null })
        .exec();
      if (!note) throw new NotFoundException('Note not found');
      return;
    }
    if (targetType === ShareTargetType.File) {
      const file = await this.fileModel
        .findOne({ _id: this.toObjectId(targetId, 'file'), ownerId: owner, isFolder: false, deletedAt: null })
        .exec();
      if (!file) throw new NotFoundException('File not found');
      return;
    }
    if (targetType === ShareTargetType.Folder) {
      const folder = await this.fileModel
        .findOne({ _id: this.toObjectId(targetId, 'folder'), ownerId: owner, isFolder: true, deletedAt: null })
        .exec();
      if (!folder) throw new NotFoundException('Folder not found');
      return;
    }
    if (targetType === ShareTargetType.Image) {
      const photo = await this.photoModel
        .findOne({ _id: this.toObjectId(targetId, 'image'), ownerId: owner, isDeleted: { $ne: true } })
        .exec();
      if (!photo) throw new NotFoundException('Image not found');
      return;
    }
    if (targetType === ShareTargetType.Calendar) {
      const event = await this.eventModel
        .findOne({ _id: this.toObjectId(targetId, 'calendar'), userId: owner })
        .exec();
      if (!event) throw new NotFoundException('Event not found');
      return;
    }
    if (targetType === ShareTargetType.Album) {
      const album = await this.albumModel
        .findOne({ _id: this.toObjectId(targetId, 'album'), userId: owner })
        .exec();
      if (!album) throw new NotFoundException('Album not found');
      return;
    }
    throw new BadRequestException('Unknown target type');
  }

  private toShareDto(share: ShareDocument) {
    return {
      id: share._id.toString(),
      token: share.token,
      targetType: share.targetType,
      targetId: share.targetId,
      expiresAt: share.expiresAt?.toISOString() ?? null,
      revokedAt: share.revokedAt?.toISOString() ?? null,
      createdAt: share.createdAt?.toISOString()
    };
  }

  private toObjectId(id: string, label: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${label} id`);
    }
    return new Types.ObjectId(id);
  }

  private async resolveTargetName(owner: Types.ObjectId, share: ShareDocument): Promise<string | null> {
    if (!Types.ObjectId.isValid(share.targetId)) return null;
    const targetId = new Types.ObjectId(share.targetId);
    if (share.targetType === ShareTargetType.Note) {
      const note = await this.noteModel
        .findOne({ _id: targetId, userId: owner, deletedAt: null })
        .exec();
      return note ? note.title || '' : null;
    }
    if (share.targetType === ShareTargetType.File) {
      const file = await this.fileModel
        .findOne({ _id: targetId, ownerId: owner, isFolder: false, deletedAt: null })
        .exec();
      return file ? file.name : null;
    }
    if (share.targetType === ShareTargetType.Folder) {
      const folder = await this.fileModel
        .findOne({ _id: targetId, ownerId: owner, isFolder: true, deletedAt: null })
        .exec();
      return folder ? folder.name : null;
    }
    if (share.targetType === ShareTargetType.Image) {
      const photo = await this.photoModel
        .findOne({ _id: targetId, ownerId: owner, isDeleted: { $ne: true } })
        .exec();
      return photo ? photo.originalName || photo.filename || '' : null;
    }
    if (share.targetType === ShareTargetType.Calendar) {
      const event = await this.eventModel
        .findOne({ _id: targetId, userId: owner })
        .exec();
      return event ? event.title || '' : null;
    }
    if (share.targetType === ShareTargetType.Album) {
      const album = await this.albumModel
        .findOne({ _id: targetId, userId: owner })
        .exec();
      return album ? album.name || '' : null;
    }
    return null;
  }

  private async getSharedAlbumAsset(token: string, imageId: string) {
    const share = await this.getShareByToken(token);
    this.assertShareActive(share);
    if (share.targetType !== ShareTargetType.Album) {
      throw new NotFoundException('Album not shared');
    }
    const albumId = this.toObjectId(share.targetId, 'album');
    const imageObjectId = this.toObjectId(imageId, 'image');
    const exists = await this.albumImageModel.exists({ albumId, imageId: imageObjectId });
    if (!exists) throw new NotFoundException('Image not in album');
    const photo = await this.photoModel
      .findOne({ _id: imageObjectId, isDeleted: { $ne: true } })
      .exec();
    if (!photo) throw new NotFoundException('Image not found');
    const file = await this.fileModel
      .findOne({ _id: photo.fileId, deletedAt: null })
      .exec();
    if (!file) throw new NotFoundException('Image not found');
    return { file, filename: photo.originalName || file.name };
  }
}
