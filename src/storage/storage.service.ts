import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Dirent, promises as fs } from 'fs';
import { basename, dirname, extname, resolve, sep } from 'path';
import { FileItem, FileDocument } from '../drive/schemas/file.schema';
import { Photo, PhotoDocument } from '../photos/schemas/photo.schema';
import { getDefaultStorageVolume, getStorageVolumeById } from '../common/storage-volumes';
import { resolveStoragePath } from '../common/storage-path';
import { getStorageRedundancyFallbackVolumes, getStorageRedundancyWriteVolumes } from '../common/storage-redundancy';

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

export type StorageUploadResult = {
  name: string;
  path: string;
  size: number;
};

@Injectable()
export class StorageService {
  constructor(
    @InjectModel(FileItem.name) private readonly fileModel: Model<FileDocument>,
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>
  ) {}

  private normalizeRelativePath(value?: string | null): string {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    if (raw.startsWith('/') || raw.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(raw)) {
      throw new BadRequestException('Invalid path');
    }
    const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = cleaned.split('/').filter((part) => part && part !== '.');
    if (parts.some((part) => part === '..')) {
      throw new BadRequestException('Invalid path');
    }
    return parts.join('/');
  }

  private resolveSafePath(ownerId: string, volumeId: string, path?: string | null) {
    const volume = getStorageVolumeById(volumeId);
    if (!volume) {
      throw new BadRequestException('Unknown volume');
    }
    const normalized = this.normalizeRelativePath(path);
    const storageKey = this.toOwnerStorageKey(ownerId, normalized);
    const base = resolve(volume.mountPath);
    const full = resolve(base, storageKey);
    if (full !== base && !full.startsWith(base + sep)) {
      throw new BadRequestException('Invalid path');
    }
    return { volume, normalized, storageKey, fullPath: full };
  }

  private sanitizeOwnerId(ownerId: string): string {
    const normalized = String(ownerId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!normalized) {
      throw new BadRequestException('Invalid user id');
    }
    return normalized;
  }

  private toOwnerStorageKey(ownerId: string, path?: string | null): string {
    const safeOwner = this.sanitizeOwnerId(ownerId);
    const normalized = this.normalizeRelativePath(path);
    return normalized ? `${safeOwner}/${normalized}` : safeOwner;
  }

  private getWriteVolumeIds(volumeId: string): string[] {
    return getStorageRedundancyWriteVolumes(volumeId);
  }

  private getFallbackVolumeIds(volumeId: string): string[] {
    return getStorageRedundancyFallbackVolumes(volumeId);
  }

  private async copyPathAcrossVolumes(
    ownerId: string,
    sourceVolumeId: string,
    sourcePath: string,
    targetVolumeId: string,
    targetPath: string
  ): Promise<void> {
    const source = this.resolveSafePath(ownerId, sourceVolumeId, sourcePath).fullPath;
    const target = this.resolveSafePath(ownerId, targetVolumeId, targetPath).fullPath;
    const sourceStats = await fs.lstat(source);
    if (sourceStats.isSymbolicLink()) {
      throw new BadRequestException('Symbolic links are not allowed');
    }

    await fs.rm(target, { recursive: true, force: true }).catch(() => undefined);
    await fs.mkdir(dirname(target), { recursive: true });
    if (sourceStats.isDirectory()) {
      await fs.cp(source, target, { recursive: true, force: true });
      return;
    }
    if (sourceStats.isFile()) {
      await fs.copyFile(source, target);
      return;
    }
    throw new BadRequestException('Unsupported path type');
  }

  private async removePathIfExists(ownerId: string, volumeId: string, path: string): Promise<void> {
    const targetPath = this.resolveSafePath(ownerId, volumeId, path).fullPath;
    let stats;
    try {
      stats = await fs.lstat(targetPath);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code === 'ENOENT') return;
      throw error;
    }

    if (stats.isSymbolicLink()) {
      throw new BadRequestException('Symbolic links are not allowed');
    }
    if (stats.isDirectory()) {
      await fs.rm(targetPath, { recursive: true, force: false });
      return;
    }
    await fs.unlink(targetPath);
  }

  async listEntries(ownerId: string, volumeId: string, path?: string | null): Promise<StorageEntryDto[]> {
    const requested = this.resolveSafePath(ownerId, volumeId, path);
    const { volume, normalized } = requested;
    const candidateVolumeIds = [volume.id, ...this.getFallbackVolumeIds(volume.id)];

    let entries: Dirent[] | null = null;
    let effectiveVolumeId = volume.id;
    for (const candidateVolumeId of candidateVolumeIds) {
      const candidate = this.resolveSafePath(ownerId, candidateVolumeId, path);
      try {
        entries = await fs.readdir(candidate.fullPath, { withFileTypes: true });
        effectiveVolumeId = candidate.volume.id;
        break;
      } catch {
        if (!normalized && candidate.volume.id === volume.id) {
          await fs.mkdir(candidate.fullPath, { recursive: true });
          entries = await fs.readdir(candidate.fullPath, { withFileTypes: true });
          effectiveVolumeId = candidate.volume.id;
          break;
        }
      }
    }
    if (!entries) {
      throw new NotFoundException('Folder not found');
    }

    const items: StorageEntryDto[] = [];
    const internalStorageByPath = new Map<string, string>();
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (!entry.isDirectory() && !entry.isFile()) continue;
      const entryPath = normalized ? `${normalized}/${entry.name}` : entry.name;
      const internalStorageKey = this.toOwnerStorageKey(ownerId, entryPath);
      internalStorageByPath.set(entryPath, internalStorageKey);
      let size: number | undefined;
      let updatedAt: string | undefined;
      if (entry.isFile()) {
        try {
          const stats = await fs.stat(resolveStoragePath(internalStorageKey, effectiveVolumeId));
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

    const storageKeys = Array.from(internalStorageByPath.values());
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
      const internalStorageKey = internalStorageByPath.get(item.path);
      if (!internalStorageKey) continue;
      const file = fileMap.get(internalStorageKey);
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

  async createFolder(ownerId: string, volumeId: string, parentPath: string, name: string): Promise<{ ok: true; path: string }> {
    const safeName = this.sanitizeEntryName(name);
    const parent = this.normalizeRelativePath(parentPath);
    const target = parent ? `${parent}/${safeName}` : safeName;
    return this.createFolderAtPath(ownerId, volumeId, target);
  }

  async createFolderAtPath(ownerId: string, volumeId: string, path: string): Promise<{ ok: true; path: string }> {
    const normalized = this.normalizeRelativePath(path);
    if (!normalized) {
      throw new BadRequestException('path is required');
    }

    const writeVolumeIds = this.getWriteVolumeIds(volumeId);
    for (const writeVolumeId of writeVolumeIds) {
      const { fullPath } = this.resolveSafePath(ownerId, writeVolumeId, normalized);
      let existingStats;
      try {
        existingStats = await fs.stat(fullPath);
      } catch {
        existingStats = null;
      }

      if (existingStats?.isFile()) {
        throw new ConflictException('A file already exists at this path');
      }
    }

    for (const writeVolumeId of writeVolumeIds) {
      const { fullPath } = this.resolveSafePath(ownerId, writeVolumeId, normalized);
      await fs.mkdir(fullPath, { recursive: true });
    }
    return { ok: true, path: normalized };
  }

  async uploadFiles(
    ownerId: string,
    volumeId: string,
    path: string,
    files: Express.Multer.File[]
  ): Promise<StorageUploadResult[]> {
    if (!files?.length) {
      throw new BadRequestException('files are required');
    }

    const writeVolumeIds = this.getWriteVolumeIds(volumeId);
    const mirrorVolumeIds = writeVolumeIds.filter((id) => id !== volumeId);
    const destination = this.resolveSafePath(ownerId, volumeId, path || '');
    let destinationStats;
    try {
      destinationStats = await fs.stat(destination.fullPath);
    } catch {
      throw new NotFoundException('Destination folder not found');
    }
    if (!destinationStats.isDirectory()) {
      throw new BadRequestException('Destination path must be a folder');
    }

    const uploaded: StorageUploadResult[] = [];
    for (const file of files) {
      if (!file || (!file.buffer && !file.path)) continue;

      const relativeInputPath = this.normalizeIncomingUploadPath(file.originalname || file.fieldname || 'file');
      const relativeDir = dirname(relativeInputPath) === '.' ? '' : dirname(relativeInputPath);
      const safeBaseName = this.sanitizeEntryName(basename(relativeInputPath));
      const targetDirPath = destination.normalized
        ? `${destination.normalized}${relativeDir ? `/${relativeDir}` : ''}`
        : relativeDir;
      const targetDir = this.resolveSafePath(ownerId, volumeId, targetDirPath);

      await fs.mkdir(targetDir.fullPath, { recursive: true });
      const targetPath = await this.resolveUniqueTargetPath(targetDir.fullPath, safeBaseName);
      const writtenSize = await this.persistUploadedFile(file, targetPath);

      for (const mirrorVolumeId of mirrorVolumeIds) {
        const mirrorTargetDir = this.resolveSafePath(ownerId, mirrorVolumeId, targetDirPath);
        await fs.mkdir(mirrorTargetDir.fullPath, { recursive: true });
        const mirrorTargetPath = resolve(mirrorTargetDir.fullPath, basename(targetPath));
        await fs.copyFile(targetPath, mirrorTargetPath);
      }

      const relativeSavedPath = targetDir.normalized
        ? `${targetDir.normalized}/${basename(targetPath)}`
        : basename(targetPath);
      uploaded.push({
        name: basename(targetPath),
        path: relativeSavedPath,
        size: file.size ?? writtenSize
      });
    }

    return uploaded;
  }

  async deleteItem(ownerId: string, volumeId: string, path: string): Promise<{ ok: true; path: string }> {
    const normalized = this.normalizeRelativePath(path);
    if (!normalized) {
      throw new BadRequestException('path is required');
    }

    const { fullPath } = this.resolveSafePath(ownerId, volumeId, normalized);
    let stats;
    try {
      stats = await fs.lstat(fullPath);
    } catch {
      throw new NotFoundException('Path not found');
    }

    if (stats.isSymbolicLink()) {
      throw new BadRequestException('Symbolic links are not allowed');
    }

    if (stats.isDirectory()) {
      await fs.rm(fullPath, { recursive: true, force: false });
    } else {
      await fs.unlink(fullPath);
    }

    const mirrorVolumeIds = this.getWriteVolumeIds(volumeId).filter((id) => id !== volumeId);
    for (const mirrorVolumeId of mirrorVolumeIds) {
      await this.removePathIfExists(ownerId, mirrorVolumeId, normalized);
    }

    return { ok: true, path: normalized };
  }

  async moveItem(ownerId: string, volumeId: string, fromPath: string, toPath: string): Promise<{ ok: true; path: string }> {
    const normalizedFrom = this.normalizeRelativePath(fromPath);
    const normalizedTo = this.normalizeRelativePath(toPath);

    if (!normalizedFrom || !normalizedTo) {
      throw new BadRequestException('from and to are required');
    }
    if (normalizedFrom === normalizedTo) {
      return { ok: true, path: normalizedTo };
    }
    if (normalizedTo.startsWith(`${normalizedFrom}/`)) {
      throw new BadRequestException('Cannot move a folder inside itself');
    }

    const from = this.resolveSafePath(ownerId, volumeId, normalizedFrom).fullPath;
    const to = this.resolveSafePath(ownerId, volumeId, normalizedTo).fullPath;

    let fromStats;
    try {
      fromStats = await fs.lstat(from);
    } catch {
      throw new NotFoundException('Source path not found');
    }

    if (fromStats.isSymbolicLink()) {
      throw new BadRequestException('Symbolic links are not allowed');
    }

    try {
      await fs.lstat(to);
      throw new ConflictException('Destination already exists');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }

    await fs.mkdir(dirname(to), { recursive: true });

    try {
      await fs.rename(from, to);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== 'EXDEV') throw err;

      await fs.cp(from, to, { recursive: true, force: false });
      if (fromStats.isDirectory()) {
        await fs.rm(from, { recursive: true, force: false });
      } else {
        await fs.unlink(from);
      }
    }

    const mirrorVolumeIds = this.getWriteVolumeIds(volumeId).filter((id) => id !== volumeId);
    for (const mirrorVolumeId of mirrorVolumeIds) {
      await this.copyPathAcrossVolumes(ownerId, volumeId, normalizedTo, mirrorVolumeId, normalizedTo);
      await this.removePathIfExists(ownerId, mirrorVolumeId, normalizedFrom);
    }

    return { ok: true, path: normalizedTo };
  }

  async ensureTarget(ownerId: string, volumeId: string, path: string, type: 'file' | 'folder'): Promise<StorageTargetResponse> {
    const { volume, normalized, storageKey, fullPath } = this.resolveSafePath(ownerId, volumeId, path);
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
        storageKey,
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
        storageKey,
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
      storageKey,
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
    const requested = this.resolveSafePath(ownerId, volumeId, path);
    const { normalized } = requested;
    if (!normalized) {
      throw new BadRequestException('path is required');
    }

    const candidateVolumeIds = [requested.volume.id, ...this.getFallbackVolumeIds(requested.volume.id)];
    for (const candidateVolumeId of candidateVolumeIds) {
      const candidate = this.resolveSafePath(ownerId, candidateVolumeId, path);
      try {
        const stats = await fs.stat(candidate.fullPath);
        if (!stats.isFile()) {
          throw new BadRequestException('Not a file');
        }
        return {
          fullPath: candidate.fullPath,
          mimeType: this.guessMimeType(basename(normalized)),
          filename: basename(normalized)
        };
      } catch (error) {
        const err = error as NodeJS.ErrnoException;
        if (error instanceof BadRequestException) {
          throw error;
        }
        if (err.code !== 'ENOENT') {
          throw error;
        }
      }
    }

    throw new NotFoundException('File not found');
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

  private sanitizeEntryName(value: string): string {
    const base = basename(String(value || '').trim());
    const sanitized = base
      .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_')
      .trim();
    if (!sanitized || sanitized === '.' || sanitized === '..') {
      throw new BadRequestException('Invalid name');
    }
    return sanitized;
  }

  private normalizeIncomingUploadPath(value: string): string {
    const raw = String(value || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = raw.split('/').filter((part) => part && part !== '.');
    if (!parts.length) return 'file';
    if (parts.some((part) => part === '..')) {
      throw new BadRequestException('Invalid upload path');
    }
    return parts.join('/');
  }

  private async resolveUniqueTargetPath(directory: string, filename: string): Promise<string> {
    const ext = extname(filename);
    const name = ext ? filename.slice(0, -ext.length) : filename;
    let attempt = 0;

    while (attempt < 1000) {
      const suffix = attempt === 0 ? '' : ` (${attempt})`;
      const candidateName = `${name}${suffix}${ext}`;
      const candidate = resolve(directory, candidateName);
      try {
        await fs.access(candidate);
        attempt += 1;
      } catch {
        return candidate;
      }
    }

    throw new ConflictException('Unable to allocate filename');
  }

  private async persistUploadedFile(file: Express.Multer.File, targetPath: string): Promise<number> {
    if (file.path) {
      try {
        await fs.rename(file.path, targetPath);
      } catch (error) {
        const err = error as NodeJS.ErrnoException;
        if (err.code !== 'EXDEV') throw err;
        await fs.copyFile(file.path, targetPath);
        await fs.unlink(file.path).catch(() => undefined);
      }
      const stats = await fs.stat(targetPath);
      return stats.size;
    }
    if (file.buffer) {
      await fs.writeFile(targetPath, file.buffer);
      return file.buffer.length;
    }
    throw new BadRequestException('Missing uploaded file payload');
  }
}
