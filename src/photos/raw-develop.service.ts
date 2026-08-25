import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { promises as fs } from 'fs';
import { Readable } from 'stream';
import sharp, { type PngOptions } from 'sharp';

type SharpInstance = ReturnType<typeof sharp>;
import { PhotosService } from './photos.service';
import {
  RawDevelopSettings,
  RAW_DEFAULT_SETTINGS,
  RawDevelopSettings as RawSettingsType
} from './raw-develop.constants';
import { isRawAsset } from './raw-develop.util';
import { RawDevelopSettingsDto } from './dto/raw-settings.dto';
import { RawRenderDto } from './dto/raw-render.dto';
import { RawExportDto } from './dto/raw-export.dto';
import { CreateRawPresetDto } from './dto/raw-preset.dto';
import {
  RawDevelopSettings as RawDevelopSettingsEntity,
  RawDevelopSettingsDocument
} from './schemas/raw-develop-settings.schema';
import { RawPreset, RawPresetDocument } from './schemas/raw-preset.schema';

const RAW_EXPORT_JPEG_DEFAULT_QUALITY = 97;
const RAW_LOSSLESS_PNG_OPTIONS: PngOptions = {
  compressionLevel: 0,
  progressive: false
};

type RawBinaryResult = {
  stream: Readable;
  fallback: boolean;
  contentType: 'image/jpeg' | 'image/png';
  fileExtension: 'jpg' | 'png';
};

@Injectable()
export class RawDevelopService {
  constructor(
    private readonly photosService: PhotosService,
    @InjectModel(RawDevelopSettingsEntity.name)
    private readonly rawSettingsModel: Model<RawDevelopSettingsDocument>,
    @InjectModel(RawPreset.name)
    private readonly rawPresetModel: Model<RawPresetDocument>
  ) {}

  async getSettings(userId: string, assetId: string): Promise<RawSettingsType> {
    const photo = await this.photosService.findOwned(userId, assetId);
    if (!isRawAsset(photo)) throw new ForbiddenException('RAW not available for this asset');

    const doc = await this.rawSettingsModel
      .findOne({ userId: new Types.ObjectId(userId), assetId })
      .exec();
    return this.normalizeSettings(doc?.settings || {});
  }

  async saveSettings(
    userId: string,
    assetId: string,
    updates: RawDevelopSettingsDto
  ): Promise<RawSettingsType> {
    const photo = await this.photosService.findOwned(userId, assetId);
    if (!isRawAsset(photo)) throw new ForbiddenException('RAW not available for this asset');

    const normalized = this.normalizeSettings(updates || {});
    await this.rawSettingsModel
      .updateOne(
        { userId: new Types.ObjectId(userId), assetId },
        { $set: { settings: normalized } },
        { upsert: true }
      )
      .exec();
    return normalized;
  }

  async renderPreview(
    userId: string,
    assetId: string,
    payload?: RawRenderDto
  ): Promise<RawBinaryResult>
  {
    const photo = await this.photosService.findOwned(userId, assetId);
    if (!isRawAsset(photo)) throw new ForbiddenException('RAW not available for this asset');

    const settings = payload?.settings
      ? this.normalizeSettings(payload.settings)
      : await this.getSettings(userId, assetId);

    const file = await this.photosService.getDriveFileForPhoto(userId, photo);
    const filePath = await this.photosService.resolveReadablePathForFile(file);
    try {
      await fs.access(filePath);
    } catch {
      throw new NotFoundException('File not found');
    }

    try {
      const pipeline = this.applyAdjustments(
        sharp(filePath, { limitInputPixels: false }).rotate(),
        settings
      );
      const buffer = await pipeline
        .withMetadata()
        .png(RAW_LOSSLESS_PNG_OPTIONS)
        .toBuffer();
      return {
        stream: Readable.from(buffer),
        fallback: false,
        contentType: 'image/png',
        fileExtension: 'png'
      };
    } catch {
      try {
        const thumbnail = await this.photosService.getThumbnailStream(userId, assetId);
        return {
          stream: thumbnail,
          fallback: true,
          contentType: 'image/jpeg',
          fileExtension: 'jpg'
        };
      } catch {
        throw new BadRequestException('RAW preview unavailable for this file');
      }
    }
  }

  async exportJpeg(
    userId: string,
    assetId: string,
    payload?: RawExportDto
  ): Promise<RawBinaryResult>
  {
    const photo = await this.photosService.findOwned(userId, assetId);
    if (!isRawAsset(photo)) throw new ForbiddenException('RAW not available for this asset');

    const settings = payload?.settings
      ? this.normalizeSettings(payload.settings)
      : await this.getSettings(userId, assetId);

    const compressionRequested = payload?.allowCompression === true || typeof payload?.quality === 'number';
    const quality = payload?.quality ?? RAW_EXPORT_JPEG_DEFAULT_QUALITY;
    if (compressionRequested && (quality < 1 || quality > 100)) {
      throw new BadRequestException('Invalid quality');
    }

    const file = await this.photosService.getDriveFileForPhoto(userId, photo);
    const filePath = await this.photosService.resolveReadablePathForFile(file);
    try {
      await fs.access(filePath);
    } catch {
      throw new NotFoundException('File not found');
    }

    try {
      const pipeline = this.applyAdjustments(
        sharp(filePath, { limitInputPixels: false }).rotate(),
        settings
      );
      if (compressionRequested) {
        const jpeg = await pipeline
          .withMetadata()
          .jpeg({ quality, chromaSubsampling: '4:4:4' })
          .toBuffer();
        return {
          stream: Readable.from(jpeg),
          fallback: false,
          contentType: 'image/jpeg',
          fileExtension: 'jpg'
        };
      }

      const png = await pipeline
        .withMetadata()
        .png(RAW_LOSSLESS_PNG_OPTIONS)
        .toBuffer();
      return {
        stream: Readable.from(png),
        fallback: false,
        contentType: 'image/png',
        fileExtension: 'png'
      };
    } catch {
      throw new BadRequestException('RAW export unavailable for this file');
    }
  }

  async listPresets(userId: string) {
    const presets = await this.rawPresetModel
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ updatedAt: -1 })
      .exec();
    return presets.map((preset) => ({
      id: preset._id.toString(),
      name: preset.name,
      settings: this.normalizeSettings(preset.settings || {})
    }));
  }

  async createPreset(userId: string, dto: CreateRawPresetDto) {
    const created = new this.rawPresetModel({
      userId: new Types.ObjectId(userId),
      name: dto.name,
      settings: this.normalizeSettings(dto.settings)
    });
    const saved = await created.save();
    return { id: saved._id.toString(), name: saved.name, settings: saved.settings };
  }

  async deletePreset(userId: string, presetId: string) {
    const result = await this.rawPresetModel
      .deleteOne({ _id: new Types.ObjectId(presetId), userId: new Types.ObjectId(userId) })
      .exec();
    if (!result.deletedCount) throw new NotFoundException('Preset not found');
  }

  async applyPreset(userId: string, assetId: string, presetId: string): Promise<RawSettingsType> {
    const photo = await this.photosService.findOwned(userId, assetId);
    if (!isRawAsset(photo)) throw new ForbiddenException('RAW not available for this asset');

    const preset = await this.rawPresetModel
      .findOne({ _id: new Types.ObjectId(presetId), userId: new Types.ObjectId(userId) })
      .exec();
    if (!preset) throw new NotFoundException('Preset not found');

    const normalized = this.normalizeSettings(preset.settings || {});
    await this.rawSettingsModel
      .updateOne(
        { userId: new Types.ObjectId(userId), assetId },
        { $set: { settings: normalized } },
        { upsert: true }
      )
      .exec();
    return normalized;
  }

  private normalizeSettings(partial: Partial<RawDevelopSettings>): RawDevelopSettings {
    return {
      ...RAW_DEFAULT_SETTINGS,
      ...partial
    } as RawDevelopSettings;
  }

  private applyAdjustments(image: SharpInstance, settings: RawDevelopSettings): SharpInstance {
    const exposure = clamp(1 + settings.exposure * 0.12, 0.2, 3.0);
    const profileSaturationBias = settings.profile === 'landscape' ? 12 : settings.profile === 'portrait' ? -8 : 0;
    const saturation = clamp(1 + (settings.saturation + settings.vibrance * 0.6 + profileSaturationBias) / 100, 0, 3.0);
    const contrast = clamp(settings.contrast, -100, 100);
    const contrastFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));
    const highlights = clamp(settings.highlights, -100, 100);
    const shadows = clamp(settings.shadows, -100, 100);
    const whites = clamp(settings.whites, -100, 100);
    const blacks = clamp(settings.blacks, -100, 100);

    const brightness =
      settings.profile === 'portrait'
        ? clamp(exposure * 1.02, 0.2, 3.0)
        : settings.profile === 'landscape'
          ? clamp(exposure * 0.99, 0.2, 3.0)
          : exposure;

    let pipeline = image.modulate({ brightness, saturation });
    if (contrast !== 0) {
      pipeline = pipeline.linear(contrastFactor, -(128 * contrastFactor) + 128);
    }

    if (Math.abs(highlights) > 0.5 || Math.abs(shadows) > 0.5) {
      const gamma = clamp(1 - shadows / 260 + highlights / 260, 0.65, 1.65);
      pipeline = pipeline.gamma(gamma);
    }

    if (Math.abs(whites) > 0.5 || Math.abs(blacks) > 0.5) {
      const gain = clamp(1 + (whites - blacks) / 260, 0.65, 1.9);
      const offset = clamp((whites + blacks) * 0.55, -90, 90);
      pipeline = pipeline.linear(gain, offset);
    }

    if (settings.sharpening > 0) {
      pipeline = pipeline.sharpen({ sigma: settings.sharpening / 50 });
    }

    if (settings.noiseReduction > 10) {
      const radius = Math.min(3, Math.max(1, Math.round(settings.noiseReduction / 40)));
      pipeline = pipeline.median(radius);
    }

    if (settings.temperature !== 0 || settings.tint !== 0) {
      const temp = clamp(settings.temperature / 100, -1, 1);
      const tint = clamp(settings.tint / 100, -1, 1);
      const r = clamp(255 + temp * 40 - tint * 20, 0, 255);
      const g = clamp(255 - temp * 20 + tint * 10, 0, 255);
      const b = clamp(255 - temp * 40 + tint * 20, 0, 255);
      pipeline = pipeline.tint({ r, g, b });
    }

    return pipeline;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
