import { promises as fs } from 'fs';

export async function cleanupUploadedTempFile(file?: Express.Multer.File | null): Promise<void> {
  if (!file?.path) return;
  await fs.rm(file.path, { force: true }).catch(() => undefined);
}

export async function cleanupUploadedTempFiles(files?: Express.Multer.File[] | null): Promise<void> {
  if (!files?.length) return;
  await Promise.all(files.map((file) => cleanupUploadedTempFile(file)));
}
