import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Dirent, promises as fs } from 'fs';
import { basename, extname, resolve, sep } from 'path';
import { FileItem, FileDocument } from '../drive/schemas/file.schema';
import { Photo, PhotoDocument } from '../photos/schemas/photo.schema';
import { getDefaultStorageVolume, getStorageVolumeById } from '../common/storage-volumes';
import { resolveStoragePath } from '../common/storage-path';

export type StorageEntryDto = {
  name: string;
  path: string;
  type: 'file' | 'folder';
  size?: number;
  updatedAt?: string;
  driveFileId?: string;
  photoId?: string;
};

export type StorageTargetResponse = {
  targetType: 'file' | 'folder';
  targetId: string;
  targetName: string;
};

@Injectable()
export class StorageService {
  constructor(
    @InjectModel(FileItem.name) private readonly fileModel: Model<FileDocument>,
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>
  ) {}

  private normalizeRelativePath(value?: string | null): string {
    const raw = String(value ?? '').trim();
    if (!raw || raw === '/') return '';
    const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = cleaned.split('/').filter((part) => part && part !== '.');
    if (parts.some((part) => part === '..')) {
      throw new BadRequestException('Invalid path');
    }
    return parts.join('/');
  }

  private resolveSafePath(volumeId: string, path?: string | null) {
    const volume = getStorageVolumeById(volumeId);
    if (!volume) {
      throw new BadRequestException('Unknown volume');
    }
    const normalized = this.normalizeRelativePath(path);
    const base = resolve(volume.mountPath);
    const full = resolve(base, normalized);
    if (full !== base && !full.startsWith(base + sep)) {
      throw new BadRequestException('Invalid path');
    }
    return { volume, normalized, fullPath: full };
  }

  async listEntries(ownerId: string, volumeId: string, path?: string | null): Promise<StorageEntryDto[]> {
    const { volume, normalized, fullPath } = this.resolveSafePath(volumeId, path);
    let entries: Dirent[];
    try {
      entries = await fs.readdir(fullPath, { withFileTypes: true });
    } catch {
      throw new NotFoundException('Folder not found');
    }

    const items: StorageEntryDto[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (!entry.isDirectory() && !entry.isFile()) continue;
      const entryPath = normalized ? `${normalized}/${entry.name}` : entry.name;
      let size: number | undefined;
      let updatedAt: string | undefined;
      if (entry.isFile()) {
        try {
          const stats = await fs.stat(resolveStoragePath(entryPath, volume.id));
          size = stats.size;
          updatedAt = stats.mtime?.toISOString();
        } catch {
          size = undefined;
        }
      }
      items.push({
        name: entry.name,
        path: entryPath,
        type: entry.isDirectory() ? 'folder' : 'file',
        size,
        updatedAt
      });
    }

    const storageKeys = items.map((item) => item.path);
    if (!storageKeys.length) return [];

    const defaultVolume = getDefaultStorageVolume();
    const volumeFilter =
      volume.id === defaultVolume.id
        ? { $in: [volume.id, null] }
        : volume.id;

    const files = await this.fileModel
      .find({
        ownerId: new Types.ObjectId(ownerId),
        storageKey: { $in: storageKeys },
        volumeId: volumeFilter
      })
      .exec();

    const fileMap = new Map<string, FileDocument>();
    for (const file of files) {
      if (!fileMap.has(file.storageKey)) fileMap.set(file.storageKey, file);
    }

    const fileIds = files.filter((file) => !file.isFolder).map((file) => file._id);
    const photos = fileIds.length
      ? await this.photoModel
          .find({
            fileId: { $in: fileIds },
            isDeleted: { $ne: true }
          })
          .exec()
      : [];
    const photoMap = new Map<string, string>();
    for (const photo of photos) {
      photoMap.set(photo.fileId.toString(), photo._id.toString());
    }

    for (const item of items) {
      const file = fileMap.get(item.path);
      if (!file) continue;
      item.driveFileId = file._id.toString();
      const photoId = photoMap.get(file._id.toString());
      if (photoId) item.photoId = photoId;
    }

    return items.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  async ensureTarget(ownerId: string, volumeId: string, path: string, type: 'file' | 'folder'): Promise<StorageTargetResponse> {
    const { volume, normalized, fullPath } = this.resolveSafePath(volumeId, path);
    if (!normalized) {
      throw new BadRequestException('path is required');
    }

    let stats;
    try {
      stats = await fs.stat(fullPath);
    } catch {
      throw new NotFoundException('Path not found');
    }

    if (type === 'folder' && !stats.isDirectory()) {
      throw new BadRequestException('Not a folder');
    }
    if (type === 'file' && !stats.isFile()) {
      throw new BadRequestException('Not a file');
    }

    const ownerObjectId = new Types.ObjectId(ownerId);
    const defaultVolume = getDefaultStorageVolume();
    const volumeFilter =
      volume.id === defaultVolume.id
        ? { $in: [volume.id, null] }
        : volume.id;

    const existing = await this.fileModel
      .findOne({
        ownerId: ownerObjectId,
        storageKey: normalized,
        volumeId: volumeFilter,
        isFolder: type === 'folder'
      })
      .exec();
    if (existing) {
      return {
        targetType: type,
        targetId: existing._id.toString(),
        targetName: existing.name
      };
    }

    const name = basename(normalized);
    if (type === 'folder') {
      const created = new this.fileModel({
        ownerId: ownerObjectId,
        isFolder: true,
        name,
        mimeType: 'folder',
        size: 0,
        storageKey: normalized,
        volumeId: volume.id
      });
      const saved = await created.save();
      return { targetType: 'folder', targetId: saved._id.toString(), targetName: name };
    }

    const created = new this.fileModel({
      ownerId: ownerObjectId,
      isFolder: false,
      name,
      mimeType: this.guessMimeType(name),
      size: stats.size,
      storageKey: normalized,
      volumeId: volume.id
    });
    const saved = await created.save();
    return { targetType: 'file', targetId: saved._id.toString(), targetName: name };
  }

  async openFile(
    ownerId: string,
    volumeId: string,
    path: string
  ): Promise<{ fullPath: string; mimeType: string; filename: string }> {
    const { volume, normalized, fullPath } = this.resolveSafePath(volumeId, path);
    if (!normalized) {
      throw new BadRequestException('path is required');
    }
    let stats;
    try {
      stats = await fs.stat(fullPath);
    } catch {
      throw new NotFoundException('File not found');
    }
    if (!stats.isFile()) {
      throw new BadRequestException('Not a file');
    }
    return {
      fullPath,
      mimeType: this.guessMimeType(basename(normalized)),
      filename: basename(normalized)
    };
  }

  private guessMimeType(name: string): string {
    const ext = extname(name).toLowerCase();
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.png') return 'image/png';
    if (ext === '.gif') return 'image/gif';
    if (ext === '.webp') return 'image/webp';
    if (ext === '.bmp') return 'image/bmp';
    if (ext === '.tif' || ext === '.tiff') return 'image/tiff';
    if (ext === '.heic' || ext === '.heif') return 'image/heif';
    if (ext === '.avif') return 'image/avif';
    if (ext === '.pdf') return 'application/pdf';
    if (ext === '.txt') return 'text/plain';
    if (ext === '.md') return 'text/markdown';
    if (ext === '.csv') return 'text/csv';
    if (ext === '.json') return 'application/json';
    if (ext === '.mp4') return 'video/mp4';
    if (ext === '.mov') return 'video/quicktime';
    if (ext === '.mp3') return 'audio/mpeg';
    return 'application/octet-stream';
  }
}
