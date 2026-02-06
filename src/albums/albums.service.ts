import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Album, AlbumDocument } from './schemas/album.schema';
import { AlbumImage, AlbumImageDocument } from './schemas/album-image.schema';
import { Photo, PhotoDocument } from '../photos/schemas/photo.schema';
import { CreateAlbumDto } from './dto/create-album.dto';
import { UpdateAlbumDto } from './dto/update-album.dto';

@Injectable()
export class AlbumsService {
  constructor(
    @InjectModel(Album.name) private readonly albumModel: Model<AlbumDocument>,
    @InjectModel(AlbumImage.name) private readonly albumImageModel: Model<AlbumImageDocument>,
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>
  ) {}

  async list(userId: string) {
    const owner = new Types.ObjectId(userId);
    const albums = await this.albumModel.find({ userId: owner }).sort({ createdAt: -1 }).exec();
    if (!albums.length) return [];
    const albumIds = albums.map((album) => album._id);
    const counts = await this.albumImageModel
      .aggregate<{ _id: Types.ObjectId; count: number }>([
        { $match: { albumId: { $in: albumIds } } },
        { $group: { _id: '$albumId', count: { $sum: 1 } } }
      ])
      .exec();
    const countMap = new Map<string, number>(counts.map((row) => [row._id.toString(), row.count]));
    return albums.map((album) => this.toDto(album, countMap.get(album._id.toString()) ?? 0));
  }

  async create(userId: string, payload: CreateAlbumDto) {
    const name = payload.name?.trim();
    if (!name) throw new BadRequestException('Name is required');
    const created = new this.albumModel({
      name,
      description: payload.description?.trim() || '',
      coverImageId: null,
      userId: new Types.ObjectId(userId)
    });
    const saved = await created.save();
    return this.toDto(saved, 0);
  }

  async update(userId: string, albumId: string, payload: UpdateAlbumDto) {
    const album = await this.findOwnedAlbum(userId, albumId);
    if (payload.name !== undefined) {
      const name = payload.name?.trim();
      if (!name) throw new BadRequestException('Name is required');
      album.name = name;
    }
    if (payload.description !== undefined) {
      album.description = payload.description?.trim() || '';
    }
    if (payload.coverImageId !== undefined) {
      if (!payload.coverImageId) {
        album.coverImageId = null;
      } else {
        const imageId = this.toObjectId(payload.coverImageId, 'image');
        const exists = await this.albumImageModel.exists({ albumId: album._id, imageId });
        if (!exists) throw new BadRequestException('Image not in album');
        album.coverImageId = imageId;
      }
    }
    const saved = await album.save();
    const count = await this.albumImageModel.countDocuments({ albumId: album._id });
    return this.toDto(saved, count);
  }

  async getAlbum(userId: string, albumId: string) {
    const album = await this.findOwnedAlbum(userId, albumId);
    const images = await this.albumImageModel
      .find({ albumId: album._id })
      .sort({ order: 1, createdAt: 1 })
      .exec();
    const photoIds = images.map((image) => image.imageId);
    const photos = photoIds.length
      ? await this.photoModel
          .find({
            _id: { $in: photoIds },
            ownerId: new Types.ObjectId(userId),
            isDeleted: { $ne: true }
          })
          .exec()
      : [];
    const photoMap = new Map(photos.map((photo) => [photo._id.toString(), photo]));
    const items = images
      .map((image) => {
        const photo = photoMap.get(image.imageId.toString());
        if (!photo) return null;
        return {
          id: image._id.toString(),
          imageId: image.imageId.toString(),
          name: photo.originalName || photo.filename || '',
          mimeType: photo.mimeType || '',
          size: photo.size ?? 0
        };
      })
      .filter((item): item is { id: string; imageId: string; name: string; mimeType: string; size: number } =>
        Boolean(item)
      );
    return {
      album: this.toDto(album, items.length),
      images: items
    };
  }

  async addImages(userId: string, albumId: string, imageIds: string[]) {
    const album = await this.findOwnedAlbum(userId, albumId);
    if (!imageIds.length) return this.getAlbum(userId, albumId);

    const owner = new Types.ObjectId(userId);
    const validPhotos = await this.photoModel
      .find({
        _id: { $in: imageIds.map((id) => this.toObjectId(id, 'image')) },
        ownerId: owner,
        isDeleted: { $ne: true }
      })
      .exec();
    const validIds = new Set(validPhotos.map((photo) => photo._id.toString()));
    const existing = await this.albumImageModel.find({ albumId: album._id }).select('imageId order').exec();
    const existingIds = new Set(existing.map((item) => item.imageId.toString()));
    let maxOrder = existing.reduce((max, item) => Math.max(max, item.order ?? 0), 0);
    const toInsert = imageIds
      .filter((id) => validIds.has(id) && !existingIds.has(id))
      .map((id) => {
        maxOrder += 1;
        return {
          albumId: album._id,
          imageId: new Types.ObjectId(id),
          order: maxOrder
        };
      });
    if (toInsert.length) {
      await this.albumImageModel.insertMany(toInsert, { ordered: false });
      if (!album.coverImageId) {
        album.coverImageId = toInsert[0].imageId;
        await album.save();
      }
    }
    return this.getAlbum(userId, albumId);
  }

  async removeImage(userId: string, albumId: string, imageId: string) {
    const album = await this.findOwnedAlbum(userId, albumId);
    const imageObjectId = this.toObjectId(imageId, 'image');
    const removed = await this.albumImageModel.findOneAndDelete({
      albumId: album._id,
      imageId: imageObjectId
    });
    if (!removed) throw new NotFoundException('Image not in album');

    if (album.coverImageId && album.coverImageId.toString() === imageId) {
      const next = await this.albumImageModel
        .findOne({ albumId: album._id })
        .sort({ order: 1, createdAt: 1 })
        .exec();
      album.coverImageId = next ? next.imageId : null;
      await album.save();
    }
    return this.getAlbum(userId, albumId);
  }

  async getOrCreateByName(userId: string, name: string) {
    const existing = await this.findByName(userId, name);
    if (existing) {
      const count = await this.albumImageModel.countDocuments({ albumId: existing._id });
      return this.toDto(existing, count);
    }
    return this.create(userId, { name });
  }

  async findByName(userId: string, name: string) {
    return this.albumModel
      .findOne({ userId: new Types.ObjectId(userId), name })
      .exec();
  }

  private async findOwnedAlbum(userId: string, albumId: string) {
    const album = await this.albumModel
      .findOne({ _id: this.toObjectId(albumId, 'album'), userId: new Types.ObjectId(userId) })
      .exec();
    if (!album) throw new NotFoundException('Album not found');
    return album;
  }

  private toDto(album: AlbumDocument, photoCount = 0) {
    return {
      id: album._id?.toString?.() ?? '',
      name: album.name,
      description: album.description || undefined,
      coverImageId: album.coverImageId ? album.coverImageId.toString() : null,
      photoCount,
      createdAt: album.createdAt?.toISOString()
    };
  }

  private toObjectId(id: string, label: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${label} id`);
    }
    return new Types.ObjectId(id);
  }
}
