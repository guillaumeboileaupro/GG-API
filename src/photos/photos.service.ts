import { BadRequestException, Inject, Injectable, NotFoundException, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Queue } from 'bullmq';
import { createReadStream, existsSync, mkdirSync, promises as fs, type Dirent } from 'fs';
import { Readable } from 'stream';
import { Model, Types } from 'mongoose';
import {
  CreatePhotoRequestDto,
  PaginatedResponseDto,
  PaginationQueryDto,
  PhotoDto,
  PhotoScanResultDto,
  UpdatePhotoRequestDto
} from 'personal-cloud-shared';
import * as exifParser from 'exif-parser';
import * as sharp from 'sharp';
import { basename, extname, join, relative, sep } from 'path';
import { resolveStoragePath, resolveThumbnailPath, resolveThumbnailsDir } from '../common/storage-path';
import { getDefaultStorageVolume, getStorageVolumeById, getStorageVolumes, resolveStorageVolume } from '../common/storage-volumes';
import { appConfig } from '../common/config';
import { DriveService } from '../drive/drive.service';
import { FileDocument } from '../drive/schemas/file.schema';
import { AlbumsService } from '../albums/albums.service';
import { Photo, PhotoDocument } from './schemas/photo.schema';
import { THUMBNAIL_QUEUE } from './photos.constants';
import { PhotoAiKeywordScore, PhotoAiService } from './photo-ai.service';
import { RAW_EXTENSIONS } from './raw-develop.constants';

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'bmp',
  'tif',
  'tiff',
  'heic',
  'heif',
  'avif',
  ...RAW_EXTENSIONS
]);
const RAW_EXTENSION_SET = new Set(RAW_EXTENSIONS);

const SKIP_SCAN_DIRS = new Set([
  'thumbnails',
  '.thumbnails',
  '@eadir',
  '.cache',
  '.git',
  'node_modules',
  '.trash',
  'trash',
  'lost+found'
]);

const THUMBNAIL_MAX_EDGE = 1024;
const THUMBNAIL_JPEG_QUALITY = 92;

export type PhotoAiAnalyzeResponse = {
  photo: PhotoDto;
  keywords: PhotoAiKeywordScore[];
  caption: string;
  source: string;
  analyzedAt: string;
};

export type PhotoAiSearchItem = {
  photo: PhotoDto;
  score: number;
  matches: string[];
};

export type PhotoAiSearchResponse = {
  keywords: string[];
  total: number;
  items: PhotoAiSearchItem[];
};

@Injectable()
export class PhotosService {
  constructor(
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>,
    @Inject(forwardRef(() => DriveService)) private readonly driveService: DriveService,
    private readonly albumsService: AlbumsService,
    private readonly photoAiService: PhotoAiService,
    @Inject(THUMBNAIL_QUEUE) private readonly thumbnailQueue: Queue
  ) {}

  async create(ownerId: string, body: CreatePhotoRequestDto): Promise<PhotoDto> {
    const file = await this.driveService.findOwnedById(ownerId, body.fileId);

    const created = new this.photoModel({
      ownerId: new Types.ObjectId(ownerId),
      fileId: new Types.ObjectId(body.fileId),
      filename: file.storageKey.split('/').pop() ?? file.storageKey,
      originalName: file.name,
      mimeType: file.mimeType,
      size: file.size,
      path: file.storageKey,
      isDeleted: false,
      description: body.description ?? '',
      locationName: body.locationName ?? '',
      locationCity: body.locationCity ?? '',
      locationCountry: body.locationCountry ?? '',
      locationLat: body.locationLat,
      locationLng: body.locationLng,
      locationPlaceId: body.locationPlaceId ?? '',
      manualKeywords: this.normalizeManualKeywords(body.manualKeywords),
      isFavorite: body.isFavorite ?? false,
      takenAt: body.takenAt ? new Date(body.takenAt) : undefined,
      exif: body.exif,
      width: body.width,
      height: body.height
    });

    const saved = await created.save();

    const readable = await this.driveService.resolveReadableStoragePath(file.storageKey, file.volumeId);
    const filePath = readable.fullPath;
    const thumbnailPath = resolveThumbnailPath(file._id.toString(), readable.volumeId);
    const thumbnailsDir = resolveThumbnailsDir(readable.volumeId);
    if (!existsSync(thumbnailsDir)) {
      mkdirSync(thumbnailsDir, { recursive: true });
    }
    await this.enqueueThumbnail(filePath, thumbnailPath);

    const dto = this.toDto(saved, file);
    if (body.isFavorite) {
      await this.syncFavoriteAlbum(ownerId, dto.id, true);
    }
    return dto;
  }

  async uploadFromFile(
    ownerId: string,
    file: Express.Multer.File,
    folderId?: string,
    volumeId?: string
  ): Promise<PhotoDto> {
    if (!file) {
      throw new BadRequestException('File is required');
    }

    const photosFolder = await this.driveService.getOrCreateFolderByName(ownerId, 'Photos');

    const driveFile = await this.driveService.createFile(ownerId, {
      folderId: folderId ?? photosFolder.id,
      name: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
      storageKey: `files/${file.filename}`,
      volumeId
    });

    const buffer = await fs.readFile(file.path);
    let width: number | undefined;
    let height: number | undefined;
    try {
      const metadata = await sharp(buffer, { limitInputPixels: false }).metadata();
      width = metadata.width ?? undefined;
      height = metadata.height ?? undefined;
    } catch {
      width = undefined;
      height = undefined;
    }

    let exif: Record<string, JsonValue> | undefined;
    let takenAt: string | undefined;
    try {
      const parsed = exifParser.create(buffer).parse();
      exif = parsed.tags as Record<string, JsonValue>;
      const taken = parsed.tags?.DateTimeOriginal as number | undefined;
      if (taken) {
        takenAt = new Date(taken * 1000).toISOString();
      }
    } catch {
      exif = undefined;
    }

    return this.create(ownerId, {
      fileId: driveFile.id,
      takenAt,
      exif,
      width,
      height
    });
  }

  async timeline(
    ownerId: string,
    query: PaginationQueryDto & { fromDate?: string; toDate?: string }
  ): Promise<PaginatedResponseDto<PhotoDto>> {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const filter: Record<string, JsonValue> = {
      ownerId: new Types.ObjectId(ownerId),
      isDeleted: { $ne: true }
    };
    if (query.fromDate || query.toDate) {
      filter.createdAt = {};
      if (query.fromDate) (filter.createdAt as Record<string, Date>).$gte = new Date(query.fromDate);
      if (query.toDate) (filter.createdAt as Record<string, Date>).$lte = new Date(query.toDate);
    }

    const [items, total] = await Promise.all([
      this.photoModel
        .find(filter)
        .sort({ takenAt: -1, createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .exec(),
      this.photoModel.countDocuments(filter).exec()
    ]);

    const fileIds = items.map((photo) => photo.fileId?.toString()).filter(Boolean) as string[];
    const files = await this.driveService.findOwnedByIds(ownerId, fileIds);
    const fileMap = new Map(files.map((file) => [file._id.toString(), file]));
    const enrichedItems = items.map((photo) => {
      const file = photo.fileId ? fileMap.get(photo.fileId.toString()) : undefined;
      return this.toDto(photo, file);
    });

    return {
      items: enrichedItems,
      page,
      pageSize,
      total
    };
  }

  async findOwned(ownerId: string, photoId: string): Promise<PhotoDocument> {
    const photo = await this.photoModel
      .findOne({
        _id: new Types.ObjectId(photoId),
        ownerId: new Types.ObjectId(ownerId),
        isDeleted: { $ne: true }
      })
      .exec();
    if (!photo) throw new NotFoundException('Photo not found');
    return photo;
  }

  async getDriveFileForPhoto(ownerId: string, photo: PhotoDocument): Promise<FileDocument> {
    return this.driveService.findOwnedById(ownerId, photo.fileId.toString());
  }

  async resolveReadablePathForFile(file: FileDocument): Promise<string> {
    const readable = await this.driveService.resolveReadableStoragePath(file.storageKey, file.volumeId);
    return readable.fullPath;
  }

  async getMetadata(ownerId: string, photoId: string): Promise<PhotoDto> {
    const photo = await this.findOwned(ownerId, photoId);
    const file = await this.driveService.findOwnedById(ownerId, photo.fileId.toString());
    return this.toDto(photo, file);
  }

  async updateMetadata(
    ownerId: string,
    photoId: string,
    updates: UpdatePhotoRequestDto
  ): Promise<PhotoDto> {
    const photo = await this.findOwned(ownerId, photoId);

    if (updates.description !== undefined) photo.description = updates.description;
    if (updates.locationName !== undefined) photo.locationName = updates.locationName;
    if (updates.locationCity !== undefined) photo.locationCity = updates.locationCity;
    if (updates.locationCountry !== undefined) photo.locationCountry = updates.locationCountry;
    if (updates.locationLat !== undefined) photo.locationLat = updates.locationLat;
    if (updates.locationLng !== undefined) photo.locationLng = updates.locationLng;
    if (updates.locationPlaceId !== undefined) photo.locationPlaceId = updates.locationPlaceId;
    if (updates.manualKeywords !== undefined) photo.manualKeywords = this.normalizeManualKeywords(updates.manualKeywords);
    if (updates.isFavorite !== undefined) photo.isFavorite = updates.isFavorite;

    const saved = await photo.save();
    if (updates.isFavorite !== undefined) {
      await this.syncFavoriteAlbum(ownerId, photoId, updates.isFavorite);
    }
    const file = await this.driveService.findOwnedById(ownerId, saved.fileId.toString());
    return this.toDto(saved, file);
  }

  async analyzePhotoAi(
    ownerId: string,
    photoId: string,
    candidateKeywords: string[] = []
  ): Promise<PhotoAiAnalyzeResponse> {
    const photo = await this.findOwned(ownerId, photoId);
    const file = await this.driveService.findOwnedById(ownerId, photo.fileId.toString());
    const { fullPath: filePath } = await this.driveService.resolveReadableStoragePath(file.storageKey, file.volumeId);
    await fs.access(filePath);

    const analyzed = await this.photoAiService.analyze({
      filePath,
      filename: photo.originalName || photo.filename,
      description: photo.description,
      locationName: this.aiLocationText(photo),
      candidateKeywords
    });

    photo.aiKeywords = analyzed.keywords;
    photo.aiCaption = analyzed.caption;
    photo.aiSource = analyzed.source;
    photo.aiUpdatedAt = new Date();
    const saved = await photo.save();

    return {
      photo: this.toDto(saved, file),
      keywords: saved.aiKeywords ?? [],
      caption: saved.aiCaption ?? '',
      source: saved.aiSource ?? analyzed.source,
      analyzedAt: saved.aiUpdatedAt?.toISOString?.() ?? new Date().toISOString()
    };
  }

  async searchByAiKeywords(
    ownerId: string,
    rawKeywords: string,
    requestedLimit?: number
  ): Promise<PhotoAiSearchResponse> {
    const keywords = this.extractKeywords(rawKeywords);
    if (!keywords.length) {
      throw new BadRequestException('At least one keyword is required');
    }

    const limit = Math.min(200, Math.max(1, requestedLimit ?? 60));
    const scanLimit = Math.max(limit * 4, 200);
    const photos = await this.photoModel
      .find({
        ownerId: new Types.ObjectId(ownerId),
        isDeleted: { $ne: true }
      })
      .sort({ takenAt: -1, createdAt: -1 })
      .limit(scanLimit)
      .exec();

    const fileIds = photos.map((photo) => photo.fileId.toString());
    const files = await this.driveService.findOwnedByIds(ownerId, fileIds);
    const fileMap = new Map(files.map((file) => [file._id.toString(), file]));

    let remainingAutoAnalyses = appConfig.photoAiAutoAnalyzeOnSearch
      ? Math.max(0, appConfig.photoAiSearchAnalyzeLimit ?? 0)
      : 0;

    const items: PhotoAiSearchItem[] = [];
    for (const photo of photos) {
      const file = fileMap.get(photo.fileId.toString());
      if (!file) continue;

      let scored = this.scorePhotoAgainstKeywords(photo, keywords);
      if (!scored.score && remainingAutoAnalyses > 0) {
        const didAnalyze = await this.tryAutoAnalyzeForSearch(photo, file, keywords);
        if (didAnalyze) {
          remainingAutoAnalyses -= 1;
          scored = this.scorePhotoAgainstKeywords(photo, keywords);
        }
      }
      if (!scored.score) continue;

      items.push({
        photo: this.toDto(photo, file),
        score: Number(scored.score.toFixed(4)),
        matches: scored.matches
      });
    }

    items.sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      const leftDate = Date.parse(left.photo.takenAt || left.photo.createdAt || '') || 0;
      const rightDate = Date.parse(right.photo.takenAt || right.photo.createdAt || '') || 0;
      return rightDate - leftDate;
    });

    return {
      keywords,
      total: items.length,
      items: items.slice(0, limit)
    };
  }

  async scanDisks(ownerId: string, volumeId?: string): Promise<PhotoScanResultDto> {
    const startedAt = Date.now();
    const volumes = volumeId ? [resolveStorageVolume(volumeId)] : getStorageVolumes();
    let scanned = 0;
    let added = 0;
    let skipped = 0;
    const photosFolder = await this.driveService.getOrCreateFolderByName(ownerId, 'Photos');

    for (const volume of volumes) {
      const basePath = volume.mountPath;
      if (!existsSync(basePath)) {
        continue;
      }
      const volumeResult = await this.scanVolume(ownerId, volume.id, basePath, photosFolder.id);
      scanned += volumeResult.scanned;
      added += volumeResult.added;
      skipped += volumeResult.skipped;
    }

    return {
      scanned,
      added,
      skipped,
      volumeCount: volumes.length,
      durationMs: Date.now() - startedAt
    };
  }

  async softDelete(ownerId: string, photoId: string): Promise<void> {
    const photo = await this.findOwned(ownerId, photoId);
    photo.isDeleted = true;
    await photo.save();
    await this.driveService.softDelete(ownerId, photo.fileId.toString());
  }

  async syncFromDriveFileUpdate(ownerId: string, file: FileDocument): Promise<void> {
    const photo = await this.photoModel
      .findOne({
        ownerId: new Types.ObjectId(ownerId),
        fileId: file._id,
        isDeleted: { $ne: true }
      })
      .exec();
    if (!photo) return;
    photo.originalName = file.name;
    photo.mimeType = file.mimeType;
    photo.size = file.size;
    photo.path = file.storageKey;
    await photo.save();
  }

  async getOriginalStream(
    ownerId: string,
    photoId: string
  ): Promise<{ stream: Readable; mimeType: string }> {
    const photo = await this.findOwned(ownerId, photoId);
    const file = await this.driveService.findOwnedById(ownerId, photo.fileId.toString());
    const readable = await this.driveService.resolveReadableStoragePath(file.storageKey, file.volumeId);
    await fs.access(readable.fullPath);
    return { stream: createReadStream(readable.fullPath), mimeType: file.mimeType };
  }

  async getThumbnailStream(ownerId: string, photoId: string): Promise<Readable> {
    const photo = await this.findOwned(ownerId, photoId);
    const file = await this.driveService.findOwnedById(ownerId, photo.fileId.toString());
    const readable = await this.driveService.resolveReadableStoragePath(file.storageKey, file.volumeId);
    const thumbnailPath = resolveThumbnailPath(photo.fileId.toString(), readable.volumeId);
    try {
      await fs.access(thumbnailPath);
    } catch {
      const thumbnailsDir = resolveThumbnailsDir(readable.volumeId);
      if (!existsSync(thumbnailsDir)) {
        mkdirSync(thumbnailsDir, { recursive: true });
      }
      await this.generateThumbnail(readable.fullPath, thumbnailPath);
    }
    return createReadStream(thumbnailPath);
  }

  toDto(photo: PhotoDocument, file?: FileDocument): PhotoDto {
    const storage = this.buildStorageInfo(file);
    return {
      id: photo._id.toString(),
      ownerId: photo.ownerId.toString(),
      fileId: photo.fileId.toString(),
      filename: photo.filename,
      originalName: photo.originalName,
      mimeType: photo.mimeType,
      size: photo.size,
      path: photo.path,
      isDeleted: photo.isDeleted,
      takenAt: photo.takenAt?.toISOString(),
      exif: photo.exif,
      width: photo.width,
      height: photo.height,
      description: photo.description,
      locationName: photo.locationName,
      locationCity: photo.locationCity,
      locationCountry: photo.locationCountry,
      locationLat: photo.locationLat ?? undefined,
      locationLng: photo.locationLng ?? undefined,
      locationPlaceId: photo.locationPlaceId,
      manualKeywords: photo.manualKeywords ?? [],
      isFavorite: photo.isFavorite ?? false,
      aiKeywords: photo.aiKeywords ?? [],
      aiCaption: photo.aiCaption ?? '',
      aiSource: photo.aiSource ?? '',
      aiUpdatedAt: photo.aiUpdatedAt?.toISOString?.(),
      diskId: storage.diskId,
      diskLabel: storage.diskLabel,
      storageType: storage.storageType,
      fileUrl: `/photos/${photo._id.toString()}/file`,
      thumbnailUrl: `/photos/${photo._id.toString()}/thumbnail`,
      createdAt: photo.createdAt?.toISOString()
    } as PhotoDto;
  }

  private extractKeywords(value: string): string[] {
    if (!value) return [];
    const chunks = value
      .split(/[,\n;]+/)
      .map((chunk) => chunk.trim())
      .filter(Boolean);

    const expanded = chunks.flatMap((chunk) => {
      const nested = chunk
        .split(/\s+/)
        .map((part) => part.trim())
        .filter((part) => part.length >= 2);
      return [chunk, ...nested];
    });

    return Array.from(
      new Set(
        expanded
          .map((keyword) => this.normalizeKeyword(keyword))
          .filter((keyword) => keyword.length >= 2)
      )
    ).slice(0, 50);
  }

  private normalizeManualKeywords(keywords?: string[]): string[] {
    if (!Array.isArray(keywords)) return [];
    const seen = new Set<string>();
    const normalized: string[] = [];
    keywords.forEach((keyword) => {
      if (typeof keyword !== 'string') return;
      const trimmed = keyword.trim();
      if (!trimmed) return;
      const key = this.normalizeKeyword(trimmed);
      if (key.length < 2 || seen.has(key)) return;
      seen.add(key);
      normalized.push(trimmed);
    });
    return normalized.slice(0, 30);
  }

  private normalizeKeyword(value: string): string {
    return (value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  private tokenize(value: string): string[] {
    return this.normalizeKeyword(value)
      .split(/[^a-z0-9]+/)
      .map((part) => part.trim())
      .filter((part) => part.length >= 2);
  }

  private scorePhotoAgainstKeywords(
    photo: PhotoDocument,
    keywords: string[]
  ): { score: number; matches: string[] } {
    if (!keywords.length) return { score: 0, matches: [] };

    const aiKeywords = (photo.aiKeywords ?? []).map((item) => ({
      label: this.normalizeKeyword(item.label || ''),
      score: typeof item.score === 'number' ? item.score : 0.6
    }));
    const caption = this.normalizeKeyword(photo.aiCaption || '');
    const metadataTexts = [
      photo.originalName || '',
      photo.filename || '',
      photo.description || '',
      photo.locationName || '',
      photo.locationCity || '',
      photo.locationCountry || '',
      (photo.manualKeywords ?? []).join(' ')
    ].map((value) => this.normalizeKeyword(value));

    let total = 0;
    const matches = new Set<string>();

    keywords.forEach((keyword) => {
      let keywordScore = 0;

      aiKeywords.forEach((item) => {
        if (!item.label) return;
        if (item.label === keyword) {
          keywordScore = Math.max(keywordScore, 2 + item.score);
          return;
        }
        if (item.label.includes(keyword) || keyword.includes(item.label)) {
          keywordScore = Math.max(keywordScore, 1.5 + item.score * 0.8);
        }
      });

      if (caption) {
        if (caption.includes(keyword)) {
          keywordScore = Math.max(keywordScore, 1.3);
        } else {
          const captionTokens = this.tokenize(caption);
          if (captionTokens.some((token) => token.includes(keyword) || keyword.includes(token))) {
            keywordScore = Math.max(keywordScore, 0.9);
          }
        }
      }

      for (const field of metadataTexts) {
        if (!field) continue;
        if (field.includes(keyword)) {
          keywordScore = Math.max(keywordScore, 1);
          break;
        }
        const tokens = this.tokenize(field);
        if (tokens.some((token) => token.includes(keyword) || keyword.includes(token))) {
          keywordScore = Math.max(keywordScore, 0.7);
          break;
        }
      }

      if (keywordScore > 0) {
        total += keywordScore;
        matches.add(keyword);
      }
    });

    return {
      score: total,
      matches: Array.from(matches)
    };
  }

  private async tryAutoAnalyzeForSearch(
    photo: PhotoDocument,
    file: FileDocument,
    keywords: string[]
  ): Promise<boolean> {
    try {
      const { fullPath: filePath } = await this.driveService.resolveReadableStoragePath(file.storageKey, file.volumeId);
      await fs.access(filePath);
      const analyzed = await this.photoAiService.analyze({
        filePath,
        filename: photo.originalName || photo.filename,
        description: photo.description,
        locationName: this.aiLocationText(photo),
        candidateKeywords: keywords
      });
      photo.aiKeywords = analyzed.keywords;
      photo.aiCaption = analyzed.caption;
      photo.aiSource = analyzed.source;
      photo.aiUpdatedAt = new Date();
      await photo.save();
      return true;
    } catch {
      return false;
    }
  }

  private buildStorageInfo(file?: FileDocument): { diskId?: string; diskLabel?: string; storageType?: 'nas' | 'ftp' | 'local' } {
    if (!file) return {};
    const defaultVolume = getDefaultStorageVolume();
    const rawVolumeId = file.volumeId ?? defaultVolume.id;
    const resolved = getStorageVolumeById(rawVolumeId) ?? defaultVolume;
    return {
      diskId: resolved.id,
      diskLabel: resolved.label,
      storageType: resolved.storageType
    };
  }

  private aiLocationText(photo: Pick<PhotoDocument, 'locationName' | 'locationCity' | 'locationCountry'>): string {
    return [photo.locationName || '', photo.locationCity || '', photo.locationCountry || '']
      .map((item) => item.trim())
      .filter(Boolean)
      .join(', ');
  }

  private async enqueueThumbnail(filePath: string, thumbnailPath: string) {
    try {
      await this.thumbnailQueue.add('generate', { filePath, thumbnailPath });
    } catch {
      await this.generateThumbnail(filePath, thumbnailPath);
    }
  }

  private async generateThumbnail(filePath: string, thumbnailPath: string) {
    try {
      await sharp(filePath, { limitInputPixels: false })
        .rotate()
        .resize({ width: THUMBNAIL_MAX_EDGE, height: THUMBNAIL_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: THUMBNAIL_JPEG_QUALITY, chromaSubsampling: '4:4:4' })
        .toFile(thumbnailPath);
      return;
    } catch {
      const embeddedPreview = await this.extractEmbeddedJpegPreview(filePath);
      if (!embeddedPreview) throw new BadRequestException('Thumbnail generation failed');
      await sharp(embeddedPreview, { limitInputPixels: false })
        .rotate()
        .resize({ width: THUMBNAIL_MAX_EDGE, height: THUMBNAIL_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: THUMBNAIL_JPEG_QUALITY, chromaSubsampling: '4:4:4' })
        .toFile(thumbnailPath);
    }
  }

  private async extractEmbeddedJpegPreview(filePath: string): Promise<Buffer | null> {
    let source: Buffer;
    try {
      source = await fs.readFile(filePath);
    } catch {
      return null;
    }
    if (source.length < 4) return null;

    const jpegStart = Buffer.from([0xff, 0xd8]);
    const jpegEnd = Buffer.from([0xff, 0xd9]);
    const candidates: Array<{ start: number; end: number; length: number }> = [];
    let searchFrom = 0;
    while (searchFrom < source.length - 2) {
      const start = source.indexOf(jpegStart, searchFrom);
      if (start < 0) break;
      const endMarker = source.indexOf(jpegEnd, start + 2);
      if (endMarker < 0) break;
      const end = endMarker + 2;
      const length = end - start;
      if (length >= 64 * 1024) {
        candidates.push({ start, end, length });
      }
      searchFrom = start + 2;
    }
    if (!candidates.length) return null;

    candidates.sort((a, b) => b.length - a.length);
    for (const candidate of candidates.slice(0, 8)) {
      const extracted = source.subarray(candidate.start, candidate.end);
      try {
        const metadata = await sharp(extracted, { limitInputPixels: false }).metadata();
        if ((metadata.width ?? 0) > 0 && (metadata.height ?? 0) > 0) {
          return Buffer.from(extracted);
        }
      } catch {
        continue;
      }
    }
    return null;
  }

  private async syncFavoriteAlbum(ownerId: string, photoId: string, favorite: boolean) {
    if (favorite) {
      const album = await this.albumsService.getOrCreateByName(ownerId, 'Favoris');
      await this.albumsService.addImages(ownerId, album.id, [photoId]);
      return;
    }
    try {
      const album = await this.albumsService.findByName(ownerId, 'Favoris');
      if (!album) return;
      await this.albumsService.removeImage(ownerId, album._id.toString(), photoId);
    } catch {
      return;
    }
  }

  private async scanVolume(
    ownerId: string,
    volumeId: string,
    basePath: string,
    folderId: string
  ): Promise<{ scanned: number; added: number; skipped: number }> {
    const counters = { scanned: 0, added: 0, skipped: 0 };
    await this.walkScanDirectory(ownerId, volumeId, basePath, basePath, folderId, counters);
    return counters;
  }

  private async walkScanDirectory(
    ownerId: string,
    volumeId: string,
    basePath: string,
    currentPath: string,
    folderId: string,
    counters: { scanned: number; added: number; skipped: number }
  ): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await fs.readdir(currentPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = join(currentPath, entry.name);
      if (entry.isDirectory()) {
        const lower = entry.name.toLowerCase();
        if (SKIP_SCAN_DIRS.has(lower)) continue;
        await this.walkScanDirectory(ownerId, volumeId, basePath, fullPath, folderId, counters);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = extname(entry.name).toLowerCase().replace('.', '');
      if (!IMAGE_EXTENSIONS.has(ext)) continue;
      counters.scanned += 1;
      const rel = relative(basePath, fullPath);
      const storageKey = this.normalizeStorageKey(rel);
      if (!storageKey || storageKey.startsWith('..')) {
        counters.skipped += 1;
        continue;
      }
      const existingFile = await this.driveService.findOwnedByStorageKey(ownerId, volumeId, storageKey);
      const fileDoc =
        existingFile ??
        (await this.driveService.createFileDocument(ownerId, {
          name: entry.name,
          mimeType: this.mimeTypeFromExtension(ext),
          size: await this.safeFileSize(fullPath),
          storageKey,
          volumeId,
          folderId
        }));
      if (!fileDoc || fileDoc.isFolder) {
        counters.skipped += 1;
        continue;
      }
      const existingPhoto = await this.photoModel
        .findOne({
          ownerId: new Types.ObjectId(ownerId),
          fileId: fileDoc._id,
          isDeleted: { $ne: true }
        })
        .exec();
      if (existingPhoto) {
        counters.skipped += 1;
        continue;
      }
      const created = new this.photoModel({
        ownerId: new Types.ObjectId(ownerId),
        fileId: fileDoc._id,
        filename: basename(fileDoc.storageKey || entry.name),
        originalName: fileDoc.name,
        mimeType: fileDoc.mimeType,
        size: fileDoc.size,
        path: fileDoc.storageKey,
        isDeleted: false
      });
      const saved = await created.save();
      const thumbnailPath = resolveThumbnailPath(fileDoc._id.toString(), fileDoc.volumeId);
      const thumbnailsDir = resolveThumbnailsDir(fileDoc.volumeId);
      if (!existsSync(thumbnailsDir)) {
        mkdirSync(thumbnailsDir, { recursive: true });
      }
      await this.enqueueThumbnail(fullPath, thumbnailPath);
      if (saved) counters.added += 1;
    }
  }

  private normalizeStorageKey(value: string) {
    if (!value) return '';
    const trimmed = value.split(sep).join('/');
    return trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
  }

  private async safeFileSize(path: string): Promise<number> {
    try {
      const stat = await fs.stat(path);
      return stat.size;
    } catch {
      return 0;
    }
  }

  private mimeTypeFromExtension(ext: string): string {
    const normalized = ext.toLowerCase();
    if (RAW_EXTENSION_SET.has(normalized)) return 'application/octet-stream';
    if (normalized === 'png') return 'image/png';
    if (normalized === 'gif') return 'image/gif';
    if (normalized === 'webp') return 'image/webp';
    if (normalized === 'bmp') return 'image/bmp';
    if (normalized === 'tif' || normalized === 'tiff') return 'image/tiff';
    if (normalized === 'heic' || normalized === 'heif') return 'image/heif';
    if (normalized === 'avif') return 'image/avif';
    return 'image/jpeg';
  }
}
