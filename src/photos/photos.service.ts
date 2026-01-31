import { BadRequestException, Inject, Injectable, NotFoundException, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Queue } from 'bullmq';
import { createReadStream, existsSync, mkdirSync, promises as fs } from 'fs';
import { Readable } from 'stream';
import { Model, Types } from 'mongoose';
import {
  CreatePhotoRequestDto,
  PaginatedResponseDto,
  PaginationQueryDto,
  PhotoDto,
  UpdatePhotoRequestDto
} from 'personal-cloud-shared';
import * as exifParser from 'exif-parser';
import * as sharp from 'sharp';
import { appConfig } from '../common/config';
import { DriveService } from '../drive/drive.service';
import { FileDocument } from '../drive/schemas/file.schema';
import { AlbumsService } from '../albums/albums.service';
import { Photo, PhotoDocument } from './schemas/photo.schema';
import { THUMBNAIL_QUEUE } from './photos.constants';

@Injectable()
export class PhotosService {
  constructor(
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>,
    @Inject(forwardRef(() => DriveService)) private readonly driveService: DriveService,
    private readonly albumsService: AlbumsService,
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
      locationLat: body.locationLat,
      locationLng: body.locationLng,
      locationPlaceId: body.locationPlaceId ?? '',
      isFavorite: body.isFavorite ?? false,
      takenAt: body.takenAt ? new Date(body.takenAt) : undefined,
      exif: body.exif,
      width: body.width,
      height: body.height
    });

    const saved = await created.save();

    const filePath = `${appConfig.storageBasePath}/${file.storageKey}`;
    const thumbnailPath = `${appConfig.storageBasePath}/thumbnails/${file._id.toString()}.jpg`;
    const thumbnailsDir = `${appConfig.storageBasePath}/thumbnails`;
    if (!existsSync(thumbnailsDir)) {
      mkdirSync(thumbnailsDir, { recursive: true });
    }
    await this.enqueueThumbnail(filePath, thumbnailPath);

    const dto = this.toDto(saved);
    if (body.isFavorite) {
      await this.syncFavoriteAlbum(ownerId, dto.id, true);
    }
    return dto;
  }

  async uploadFromFile(
    ownerId: string,
    file: Express.Multer.File,
    folderId?: string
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
      storageKey: `files/${file.filename}`
    });

    const buffer = await fs.readFile(file.path);
    const metadata = await sharp(buffer).metadata();
    const width = metadata.width ?? undefined;
    const height = metadata.height ?? undefined;

    let exif: Record<string, unknown> | undefined;
    let takenAt: string | undefined;
    try {
      const parsed = exifParser.create(buffer).parse();
      exif = parsed.tags as Record<string, unknown>;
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
    const filter: Record<string, unknown> = {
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

    return {
      items: items.map((photo) => this.toDto(photo)),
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

  async getMetadata(ownerId: string, photoId: string): Promise<PhotoDto> {
    const photo = await this.findOwned(ownerId, photoId);
    return this.toDto(photo);
  }

  async updateMetadata(
    ownerId: string,
    photoId: string,
    updates: UpdatePhotoRequestDto
  ): Promise<PhotoDto> {
    const photo = await this.findOwned(ownerId, photoId);

    if (updates.description !== undefined) photo.description = updates.description;
    if (updates.locationName !== undefined) photo.locationName = updates.locationName;
    if (updates.locationLat !== undefined) photo.locationLat = updates.locationLat;
    if (updates.locationLng !== undefined) photo.locationLng = updates.locationLng;
    if (updates.locationPlaceId !== undefined) photo.locationPlaceId = updates.locationPlaceId;
    if (updates.isFavorite !== undefined) photo.isFavorite = updates.isFavorite;

    const saved = await photo.save();
    if (updates.isFavorite !== undefined) {
      await this.syncFavoriteAlbum(ownerId, photoId, updates.isFavorite);
    }
    return this.toDto(saved);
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
    const filePath = `${appConfig.storageBasePath}/${file.storageKey}`;
    await fs.access(filePath);
    return { stream: createReadStream(filePath), mimeType: file.mimeType };
  }

  async getThumbnailStream(ownerId: string, photoId: string): Promise<Readable> {
    const photo = await this.findOwned(ownerId, photoId);
    const thumbnailPath = `${appConfig.storageBasePath}/thumbnails/${photo.fileId.toString()}.jpg`;
    try {
      await fs.access(thumbnailPath);
    } catch {
      const file = await this.driveService.findOwnedById(ownerId, photo.fileId.toString());
      const filePath = `${appConfig.storageBasePath}/${file.storageKey}`;
      const thumbnailsDir = `${appConfig.storageBasePath}/thumbnails`;
      if (!existsSync(thumbnailsDir)) {
        mkdirSync(thumbnailsDir, { recursive: true });
      }
      await this.generateThumbnail(filePath, thumbnailPath);
    }
    return createReadStream(thumbnailPath);
  }

  toDto(photo: PhotoDocument): PhotoDto {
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
      locationLat: photo.locationLat,
      locationLng: photo.locationLng,
      locationPlaceId: photo.locationPlaceId,
      isFavorite: photo.isFavorite ?? false,
      fileUrl: `/photos/${photo._id.toString()}/file`,
      thumbnailUrl: `/photos/${photo._id.toString()}/thumbnail`,
      createdAt: photo.createdAt?.toISOString()
    } as PhotoDto;
  }

  private async enqueueThumbnail(filePath: string, thumbnailPath: string) {
    try {
      await this.thumbnailQueue.add('generate', { filePath, thumbnailPath });
    } catch {
      await this.generateThumbnail(filePath, thumbnailPath);
    }
  }

  private async generateThumbnail(filePath: string, thumbnailPath: string) {
    await sharp(filePath)
      .resize({ width: 640, height: 640, fit: 'inside' })
      .jpeg({ quality: 82 })
      .toFile(thumbnailPath);
  }

  private async syncFavoriteAlbum(ownerId: string, photoId: string, favorite: boolean) {
    if (favorite) {
      const album = await this.albumsService.getOrCreateByName(ownerId, 'Favoris');
      await this.albumsService.addPhotos(ownerId, album.id, [photoId]);
      return;
    }
    try {
      const album = await this.albumsService.findByName(ownerId, 'Favoris');
      if (!album) return;
      await this.albumsService.removePhotos(ownerId, album.id, [photoId]);
    } catch {
      return;
    }
  }
}
