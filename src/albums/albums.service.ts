import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Album, AlbumDocument } from './schemas/album.schema';
import { Photo, PhotoDocument } from '../photos/schemas/photo.schema';

@Injectable()
export class AlbumsService {
  constructor(
    @InjectModel(Album.name) private readonly albumModel: Model<AlbumDocument>,
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>
  ) {}

  async list(ownerId: string) {
    const albums = await this.albumModel
      .find({ ownerId: new Types.ObjectId(ownerId) })
      .sort({ updatedAt: -1 })
      .exec();
    return albums.map((album) => this.toDto(album));
  }

  async create(ownerId: string, name: string) {
    if (!name) throw new BadRequestException('Name is required');
    const created = new this.albumModel({
      name,
      ownerId: new Types.ObjectId(ownerId),
      photoIds: []
    });
    const saved = await created.save();
    return this.toDto(saved);
  }

  async getOrCreateByName(ownerId: string, name: string) {
    const existing = await this.findByName(ownerId, name);
    if (existing) return this.toDto(existing);
    return this.create(ownerId, name);
  }

  async findByName(ownerId: string, name: string) {
    return this.albumModel
      .findOne({ ownerId: new Types.ObjectId(ownerId), name })
      .exec();
  }

  async addPhotos(ownerId: string, albumId: string, photoIds: string[]) {
    const album = await this.albumModel
      .findOne({ _id: new Types.ObjectId(albumId), ownerId: new Types.ObjectId(ownerId) })
      .exec();
    if (!album) throw new NotFoundException('Album not found');

    const validPhotos = await this.photoModel
      .find({
        _id: { $in: photoIds.map((id) => new Types.ObjectId(id)) },
        ownerId: new Types.ObjectId(ownerId),
        isDeleted: { $ne: true }
      })
      .exec();
    const validIds = new Set(validPhotos.map((photo) => photo._id.toString()));
    const merged = new Set<string>(album.photoIds.map((id) => id.toString()));
    photoIds.forEach((id) => {
      if (validIds.has(id)) merged.add(id);
    });
    album.photoIds = Array.from(merged).map((id) => new Types.ObjectId(id));
    const saved = await album.save();
    return this.toDto(saved);
  }

  async removePhotos(ownerId: string, albumId: string, photoIds: string[]) {
    const album = await this.albumModel
      .findOne({ _id: new Types.ObjectId(albumId), ownerId: new Types.ObjectId(ownerId) })
      .exec();
    if (!album) throw new NotFoundException('Album not found');

    const removeSet = new Set(photoIds);
    album.photoIds = (album.photoIds || [])
      .map((id) => id.toString())
      .filter((id) => !removeSet.has(id))
      .map((id) => new Types.ObjectId(id));
    const saved = await album.save();
    return this.toDto(saved);
  }

  toDto(album: AlbumDocument) {
    return {
      id: album._id?.toString?.() ?? '',
      name: album.name,
      title: album.name,
      photoIds: album.photoIds?.map((id) => id.toString()) ?? [],
      createdAt: album.createdAt,
      updatedAt: album.updatedAt
    };
  }
}
