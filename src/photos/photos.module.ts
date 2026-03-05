import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Queue } from 'bullmq';
import { appConfig } from '../common/config';
import { DriveModule } from '../drive/drive.module';
import { AlbumsModule } from '../albums/albums.module';
import { PhotosController } from './photos.controller';
import { RawDevelopController } from './raw-develop.controller';
import { RawPresetsController } from './raw-presets.controller';
import { PhotosService } from './photos.service';
import { Photo, PhotoSchema } from './schemas/photo.schema';
import { THUMBNAIL_QUEUE } from './photos.constants';
import {
  RawDevelopSettings,
  RawDevelopSettingsSchema
} from './schemas/raw-develop-settings.schema';
import { RawPreset, RawPresetSchema } from './schemas/raw-preset.schema';
import { RawDevelopService } from './raw-develop.service';
import { PhotoAiService } from './photo-ai.service';

type ThumbnailQueueFallback = Pick<Queue, 'add'>;

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Photo.name, schema: PhotoSchema },
      { name: RawDevelopSettings.name, schema: RawDevelopSettingsSchema },
      { name: RawPreset.name, schema: RawPresetSchema }
    ]),
    forwardRef(() => DriveModule),
    AlbumsModule
  ],
  controllers: [PhotosController, RawDevelopController, RawPresetsController],
  providers: [
    {
      provide: THUMBNAIL_QUEUE,
      useFactory: () => {
        try {
          return new Queue(THUMBNAIL_QUEUE, {
            connection: {
              host: appConfig.redisHost,
              port: appConfig.redisPort,
              password: appConfig.redisPassword || undefined,
              lazyConnect: true
            }
          });
        } catch {
          const fallback: ThumbnailQueueFallback = {
            add: async () => {
              throw new Error('Redis unavailable');
            }
          };
          return fallback as Queue;
        }
      }
    },
    PhotosService,
    RawDevelopService,
    PhotoAiService
  ],
  exports: [PhotosService]
})
export class PhotosModule {}
