import { BadRequestException, Inject, Injectable, NotFoundException, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { promises as fs } from 'fs';
import { dirname } from 'path';
import { FileItemDto, PaginatedResponseDto } from 'gg-shared';
import { FileItem, FileDocument } from './schemas/file.schema';
import { PhotosService } from '../photos/photos.service';
import {
  getDefaultStorageVolume,
  getStorageVolumeById,
  getStorageVolumes,
  resolveStorageVolume
} from '../common/storage-volumes';
import { resolveStorageDir, resolveStoragePath } from '../common/storage-path';
import { getStorageRedundancyFallbackVolumes } from '../common/storage-redundancy';

@Injectable()
export class DriveService {
  constructor(
    @InjectModel(FileItem.name) private readonly fileModel: Model<FileDocument>,
    @Inject(forwardRef(() => PhotosService)) private readonly photosService: PhotosService
  ) {}

  async getOrCreateFolderByName(ownerId: string, name: string, parentId?: string): Promise<FileItemDto> {
    const existing = await this.fileModel
      .findOne({
        ownerId: new Types.ObjectId(ownerId),
        isFolder: true,
        name,
        folderId: parentId ? new Types.ObjectId(parentId) : undefined,
        deletedAt: null
      })
      .exec();
    if (existing) return this.toDto(existing);
    return this.createFolder(ownerId, name, parentId);
  }

  async createFile(
    ownerId: string,
    data: { folderId?: string; name: string; mimeType: string; size: number; storageKey: string; volumeId?: string }
  ): Promise<FileItemDto> {
    const volume = resolveStorageVolume(data.volumeId);
    if (data.storageKey) {
      await this.replicateStorageKeyAcrossMirrors(data.storageKey, volume.id);
    }

    const created = new this.fileModel({
      ownerId: new Types.ObjectId(ownerId),
      folderId: data.folderId ? new Types.ObjectId(data.folderId) : undefined,
      isFolder: false,
      name: data.name,
      mimeType: data.mimeType,
      size: data.size,
      storageKey: data.storageKey,
      volumeId: volume.id
    });
    const saved = await created.save();
    return this.toDto(saved);
  }

  async createFolder(ownerId: string, name: string, parentId?: string): Promise<FileItemDto> {
    const created = new this.fileModel({
      ownerId: new Types.ObjectId(ownerId),
      folderId: parentId ? new Types.ObjectId(parentId) : undefined,
      isFolder: true,
      name,
      mimeType: 'folder',
      size: 0,
      storageKey: `folders/${new Types.ObjectId().toString()}`
    });
    const saved = await created.save();
    return this.toDto(saved);
  }

  async listFiles(
    ownerId: string,
    params: { folderId?: string; search?: string; trashed?: boolean; page?: number; pageSize?: number }
  ): Promise<PaginatedResponseDto<FileItemDto>> {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));
    const filter: Record<string, JsonValue> = {
      ownerId: new Types.ObjectId(ownerId),
      isFolder: false
    };
    if (params.folderId) {
      const normalized = params.folderId.trim();
      if (normalized && normalized !== 'root') {
        if (!Types.ObjectId.isValid(normalized)) {
          throw new BadRequestException('Invalid folderId');
        }
        filter.folderId = new Types.ObjectId(normalized);
      }
    }
    if (params.search) filter.name = { $regex: params.search, $options: 'i' };
    if (params.trashed) filter.deletedAt = { $ne: null };
    if (!params.trashed) filter.deletedAt = null;

    const [items, total] = await Promise.all([
      this.fileModel
        .find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .exec(),
      this.fileModel.countDocuments(filter).exec()
    ]);

    return {
      items: items.map((item) => this.toDto(item)),
      page,
      pageSize,
      total
    };
  }

  async listFolders(
    ownerId: string,
    params: { parentId?: string; search?: string; trashed?: boolean; page?: number; pageSize?: number }
  ): Promise<PaginatedResponseDto<FileItemDto>> {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 200));
    const filter: Record<string, JsonValue> = {
      ownerId: new Types.ObjectId(ownerId),
      isFolder: true
    };
    if (params.parentId) {
      const normalized = params.parentId.trim();
      if (normalized && normalized !== 'root') {
        if (!Types.ObjectId.isValid(normalized)) {
          throw new BadRequestException('Invalid parentId');
        }
        filter.folderId = new Types.ObjectId(normalized);
      }
    }
    if (params.search) filter.name = { $regex: params.search, $options: 'i' };
    if (params.trashed) filter.deletedAt = { $ne: null };
    if (!params.trashed) filter.deletedAt = null;

    const [items, total] = await Promise.all([
      this.fileModel
        .find(filter)
        .sort({ name: 1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .exec(),
      this.fileModel.countDocuments(filter).exec()
    ]);

    return {
      items: items.map((item) => this.toDto(item)),
      page,
      pageSize,
      total
    };
  }

  async updateFolder(ownerId: string, id: string, updates: { name?: string; parentId?: string | null }) {
    const folder = await this.fileModel
      .findOne({
        _id: new Types.ObjectId(id),
        ownerId: new Types.ObjectId(ownerId),
        isFolder: true,
        deletedAt: null
      })
      .exec();
    if (!folder) throw new NotFoundException('Folder not found');
    if (updates.name) folder.name = updates.name;
    if (updates.parentId !== undefined) {
      folder.folderId = updates.parentId ? new Types.ObjectId(updates.parentId) : undefined;
    }
    const saved = await folder.save();
    return this.toDto(saved);
  }

  async updateFile(ownerId: string, id: string, updates: { name?: string; folderId?: string | null }) {
    const file = await this.fileModel
      .findOne({
        _id: new Types.ObjectId(id),
        ownerId: new Types.ObjectId(ownerId),
        isFolder: false,
        deletedAt: null
      })
      .exec();
    if (!file) throw new NotFoundException('File not found');

    if (updates.name) {
      file.name = updates.name;
    }
    if (updates.folderId !== undefined) {
      if (updates.folderId) {
        const folder = await this.fileModel
          .findOne({
            _id: new Types.ObjectId(updates.folderId),
            ownerId: new Types.ObjectId(ownerId),
            isFolder: true,
            deletedAt: null
          })
          .exec();
        if (!folder) throw new NotFoundException('Folder not found');
        file.folderId = folder._id;
      } else {
        file.folderId = undefined;
      }
    }

    const saved = await file.save();
    await this.photosService.syncFromDriveFileUpdate(ownerId, saved);
    return this.toDto(saved);
  }

  async moveFileToVolume(ownerId: string, id: string, volumeId: string): Promise<FileItemDto> {
    const file = await this.fileModel
      .findOne({
        _id: new Types.ObjectId(id),
        ownerId: new Types.ObjectId(ownerId),
        isFolder: false,
        deletedAt: null
      })
      .exec();
    if (!file) throw new NotFoundException('File not found');
    if (!file.storageKey) throw new BadRequestException('Missing storage key');
    const targetVolume = resolveStorageVolume(volumeId);
    if (file.volumeId === targetVolume.id) return this.toDto(file);

    const sourcePath = resolveStoragePath(file.storageKey, file.volumeId);
    const targetPath = resolveStoragePath(file.storageKey, targetVolume.id);
    await fs.mkdir(resolveStorageDir('files', targetVolume.id), { recursive: true });
    await this.moveOnDisk(sourcePath, targetPath);
    await this.replicateStorageKeyAcrossMirrors(file.storageKey, targetVolume.id);

    file.volumeId = targetVolume.id;
    const saved = await file.save();
    await this.photosService.syncFromDriveFileUpdate(ownerId, saved);
    return this.toDto(saved);
  }

  async softDelete(ownerId: string, id: string) {
    const item = await this.fileModel
      .findOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId), deletedAt: null })
      .exec();
    if (!item) throw new NotFoundException('File not found');
    item.deletedAt = new Date();
    await item.save();
  }

  async restore(ownerId: string, id: string) {
    const item = await this.fileModel
      .findOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId), deletedAt: { $ne: null } })
      .exec();
    if (!item) throw new NotFoundException('File not found');
    item.deletedAt = undefined;
    await item.save();
  }

  async getDownload(ownerId: string, id: string): Promise<FileDocument> {
    const file = await this.fileModel
      .findOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId), isFolder: false, deletedAt: null })
      .exec();
    if (!file) throw new NotFoundException('File not found');
    if (!file.storageKey) throw new BadRequestException('Missing storage key');
    return file;
  }

  async resolveReadableStoragePath(
    storageKey: string,
    volumeId?: string | null
  ): Promise<{ fullPath: string; volumeId: string }> {
    const baseVolume = resolveStorageVolume(volumeId);
    const candidates = Array.from(
      new Set([
        baseVolume.id,
        ...getStorageRedundancyFallbackVolumes(baseVolume.id),
        ...getStorageVolumes().map((volume) => volume.id)
      ])
    );
    for (const candidateVolumeId of candidates) {
      const candidatePath = resolveStoragePath(storageKey, candidateVolumeId);
      try {
        const stats = await fs.stat(candidatePath);
        if (!stats.isFile()) continue;
        return { fullPath: candidatePath, volumeId: candidateVolumeId };
      } catch {
        continue;
      }
    }
    throw new NotFoundException('File not found on any redundant volume');
  }

  async findOwnedById(ownerId: string, fileId: string): Promise<FileDocument> {
    const file = await this.fileModel
      .findOne({ _id: new Types.ObjectId(fileId), ownerId: new Types.ObjectId(ownerId) })
      .exec();
    if (!file) throw new NotFoundException('File not found');
    return file;
  }

  async findOwnedByIds(ownerId: string, fileIds: string[]): Promise<FileDocument[]> {
    const uniqueIds = Array.from(new Set(fileIds)).filter((id) => Types.ObjectId.isValid(id));
    if (!uniqueIds.length) return [];
    return this.fileModel
      .find({
        _id: { $in: uniqueIds.map((id) => new Types.ObjectId(id)) },
        ownerId: new Types.ObjectId(ownerId)
      })
      .exec();
  }

  async findOwnedByStorageKey(
    ownerId: string,
    volumeId: string,
    storageKey: string
  ): Promise<FileDocument | null> {
    const defaultVolume = getDefaultStorageVolume();
    const volumeFilter =
      volumeId === defaultVolume.id
        ? { $in: [volumeId, null] }
        : volumeId;
    return this.fileModel
      .findOne({
        ownerId: new Types.ObjectId(ownerId),
        volumeId: volumeFilter,
        storageKey,
        isFolder: false
      })
      .exec();
  }

  async createFileDocument(
    ownerId: string,
    data: {
      name: string;
      mimeType: string;
      size: number;
      storageKey: string;
      volumeId?: string;
      folderId?: string;
    }
  ): Promise<FileDocument> {
    const created = new this.fileModel({
      ownerId: new Types.ObjectId(ownerId),
      folderId: data.folderId ? new Types.ObjectId(data.folderId) : undefined,
      isFolder: false,
      name: data.name,
      mimeType: data.mimeType,
      size: data.size,
      storageKey: data.storageKey,
      volumeId: data.volumeId
    });
    return created.save();
  }

  toDto(file: FileDocument): FileItemDto {
    const defaultVolume = getDefaultStorageVolume();
    const rawVolumeId = file.volumeId ?? undefined;
    const knownVolume = rawVolumeId ? getStorageVolumeById(rawVolumeId) : undefined;
    const resolvedVolumeId = knownVolume?.id ?? defaultVolume.id;
    const volumeLabel = knownVolume?.label ?? defaultVolume.label;

    return {
      id: file._id.toString(),
      ownerId: file.ownerId.toString(),
      folderId: file.folderId?.toString(),
      name: file.name,
      mimeType: file.mimeType,
      size: file.size,
      storageKey: file.storageKey,
      volumeId: resolvedVolumeId,
      volumeLabel,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
      deletedAt: file.deletedAt,
      isFolder: file.isFolder,
      parentId: file.folderId?.toString(),
      type: file.mimeType
    } as FileItemDto;
  }

  private async replicateStorageKeyAcrossMirrors(storageKey: string, sourceVolumeId: string): Promise<void> {
    const mirrorVolumeIds = getStorageRedundancyFallbackVolumes(sourceVolumeId);
    if (!mirrorVolumeIds.length) return;

    const sourcePath = resolveStoragePath(storageKey, sourceVolumeId);
    let sourceStats;
    try {
      sourceStats = await fs.stat(sourcePath);
    } catch {
      throw new NotFoundException(`Source file missing on volume ${sourceVolumeId}`);
    }
    if (!sourceStats.isFile()) return;

    for (const mirrorVolumeId of mirrorVolumeIds) {
      const targetPath = resolveStoragePath(storageKey, mirrorVolumeId);
      await fs.mkdir(dirname(targetPath), { recursive: true });
      await fs.copyFile(sourcePath, targetPath);
    }
  }

  private async moveOnDisk(sourcePath: string, targetPath: string) {
    try {
      await fs.mkdir(dirname(targetPath), { recursive: true });
      await fs.rename(sourcePath, targetPath);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== 'EXDEV') throw err;
      await fs.copyFile(sourcePath, targetPath);
      await fs.unlink(sourcePath);
    }
  }
}
