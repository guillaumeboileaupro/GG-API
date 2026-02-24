import { Worker } from 'bullmq';
import { promises as fs } from 'fs';
import { dirname } from 'path';
import * as sharp from 'sharp';
import { appConfig } from './common/config';

const THUMBNAIL_MAX_EDGE = 1024;
const THUMBNAIL_JPEG_QUALITY = 92;

const worker = new Worker(
  'thumbnails',
  async (job) => {
    const { filePath, thumbnailPath } = job.data as {
      filePath: string;
      thumbnailPath: string;
    };

    await fs.mkdir(dirname(thumbnailPath), { recursive: true });
    await sharp(filePath, { limitInputPixels: false })
      .rotate()
      .resize({ width: THUMBNAIL_MAX_EDGE, height: THUMBNAIL_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: THUMBNAIL_JPEG_QUALITY, chromaSubsampling: '4:4:4' })
      .toFile(thumbnailPath);
  },
  {
    connection: {
      host: appConfig.redisHost,
      port: appConfig.redisPort,
      password: appConfig.redisPassword || undefined,
      lazyConnect: true
    }
  }
);

worker.on('failed', (job, err) => {
  // eslint-disable-next-line no-console
  console.error('Thumbnail job failed', job?.id, err.message);
});

worker.on('error', (err) => {
  // eslint-disable-next-line no-console
  console.error('Worker error', err.message);
});
