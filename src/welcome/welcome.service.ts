import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Album, AlbumDocument } from '../albums/schemas/album.schema';
import { FileItem, FileDocument } from '../drive/schemas/file.schema';
import { Photo, PhotoDocument } from '../photos/schemas/photo.schema';
import { WelcomeSummary } from './dto/welcome-summary.dto';
import { CreateWelcomeLocationDto } from './dto/welcome-location.dto';
import { WelcomeLocation, WelcomeLocationDocument } from './schemas/welcome-location.schema';

@Injectable()
export class WelcomeService {
  constructor(
    @InjectModel(FileItem.name) private readonly fileModel: Model<FileDocument>,
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>,
    @InjectModel(Album.name) private readonly albumModel: Model<AlbumDocument>,
    @InjectModel(WelcomeLocation.name)
    private readonly locationModel: Model<WelcomeLocationDocument>
  ) {}

  async summary(ownerId: string): Promise<WelcomeSummary> {
    const owner = new Types.ObjectId(ownerId);
    const [files, photos, albums] = await Promise.all([
      this.fileModel.find({ ownerId: owner }).sort({ updatedAt: -1 }).limit(5).exec(),
      this.photoModel
        .find({ ownerId: owner, isDeleted: { $ne: true } })
        .sort({ createdAt: -1 })
        .limit(5)
        .exec(),
      this.albumModel.find({ userId: owner }).sort({ createdAt: -1 }).limit(5).exec()
    ]);

    const coverIds = albums
      .map((album) => album.coverImageId?.toString())
      .filter((id): id is string => Boolean(id));
    const coverPhotos = coverIds.length
      ? await this.photoModel
          .find({ _id: { $in: coverIds.map((id) => new Types.ObjectId(id)) }, isDeleted: { $ne: true } })
          .exec()
      : [];
    const coverMap = new Map(coverPhotos.map((photo) => [photo._id.toString(), photo]));

    return {
      recentFiles: files.map((file) => ({
        id: file._id.toString(),
        name: file.name,
        type: file.mimeType,
        updatedAt: file.updatedAt?.toISOString()
      })),
      recentPhotos: photos.map((photo) => ({
        id: photo._id.toString(),
        thumbUrl: `/photos/${photo._id.toString()}/thumbnail`,
        createdAt: photo.createdAt?.toISOString()
      })),
      recentAlbums: albums.map((album) => {
        const coverId = album.coverImageId?.toString();
        const coverPhoto = coverId ? coverMap.get(coverId) : undefined;
        return {
          id: album._id.toString(),
          name: album.name,
          coverPhotoUrl: coverPhoto ? `/photos/${coverPhoto._id.toString()}/thumbnail` : undefined,
          createdAt: album.createdAt?.toISOString()
        };
      })
    };
  }

  async listLocations(ownerId: string) {
    const owner = new Types.ObjectId(ownerId);
    const locations = await this.locationModel.find({ ownerId: owner }).sort({ createdAt: 1 }).exec();
    return locations.map((location) => ({
      id: location._id.toString(),
      name: location.name,
      lat: location.lat,
      lon: location.lon,
      country: location.country,
      timezone: location.timezone
    }));
  }

  async addLocation(ownerId: string, payload: CreateWelcomeLocationDto) {
    if (!payload.name || payload.lat === undefined || payload.lon === undefined) {
      throw new BadRequestException('Invalid location');
    }
    const owner = new Types.ObjectId(ownerId);
    const existing = await this.locationModel
      .findOne({
        ownerId: owner,
        name: payload.name,
        lat: payload.lat,
        lon: payload.lon
      })
      .exec();
    if (existing) {
      return {
        id: existing._id.toString(),
        name: existing.name,
        lat: existing.lat,
        lon: existing.lon,
        country: existing.country,
        timezone: existing.timezone
      };
    }
    const created = new this.locationModel({
      ownerId: owner,
      name: payload.name,
      lat: payload.lat,
      lon: payload.lon,
      country: payload.country || '',
      timezone: payload.timezone || ''
    });
    const saved = await created.save();
    return {
      id: saved._id.toString(),
      name: saved.name,
      lat: saved.lat,
      lon: saved.lon,
      country: saved.country,
      timezone: saved.timezone
    };
  }

  async removeLocation(ownerId: string, locationId: string) {
    const owner = new Types.ObjectId(ownerId);
    const deleted = await this.locationModel
      .findOneAndDelete({ _id: new Types.ObjectId(locationId), ownerId: owner })
      .exec();
    if (!deleted) throw new NotFoundException('Location not found');
  }

  async geocode(query: string) {
    if (!query) return [];
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      query
    )}&count=6&language=fr&format=json`;
    const resp = await fetch(url);
    if (!resp.ok) throw new BadRequestException('Geocoding failed');
    const data = (await resp.json()) as {
      results?: Array<{
        name: string;
        latitude: number;
        longitude: number;
        country?: string;
        admin1?: string;
        timezone?: string;
      }>;
    };
    return (
      data.results?.map((item) => ({
        name: item.admin1 ? `${item.name}, ${item.admin1}` : item.name,
        lat: item.latitude,
        lon: item.longitude,
        country: item.country || '',
        timezone: item.timezone || ''
      })) ?? []
    );
  }

  async weather(lat: number, lon: number) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      throw new BadRequestException('Invalid coordinates');
    }
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,wind_speed_10m&timezone=auto`;
    const resp = await fetch(url);
    if (!resp.ok) throw new BadRequestException('Weather failed');
    const data = (await resp.json()) as {
      latitude: number;
      longitude: number;
      timezone: string;
      current: {
        time: string;
        temperature_2m: number;
        weather_code: number;
        wind_speed_10m: number;
      };
    };
    return {
      latitude: data.latitude,
      longitude: data.longitude,
      timezone: data.timezone,
      current: {
        time: data.current?.time,
        temperature: data.current?.temperature_2m,
        weatherCode: data.current?.weather_code,
        windSpeed: data.current?.wind_speed_10m
      }
    };
  }
}
