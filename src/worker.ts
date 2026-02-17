import { Worker } from 'bullmq';
import { promises as fs } from 'fs';
import { dirname } from 'path';
import sharp from 'sharp';
import { appConfig } from './common/config';

const worker = new Worker(
  'thumbnails',
  async (job) => {
    const { filePath, thumbnailPath } = job.data as {
      filePath: string;
      thumbnailPath: string;
    };

    await fs.mkdir(dirname(thumbnailPath), { recursive: true });
    await sharp(filePath).resize({ width: 512 }).jpeg({ quality: 80 }).toFile(thumbnailPath);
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
