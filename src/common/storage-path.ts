import { join } from 'path';
import { resolveStorageVolume } from './storage-volumes';

export function resolveStorageMountPath(volumeId?: string | null): string {
  return resolveStorageVolume(volumeId).mountPath;
}

export function resolveStoragePath(storageKey: string, volumeId?: string | null): string {
  return join(resolveStorageMountPath(volumeId), storageKey);
}

export function resolveStorageDir(dir: string, volumeId?: string | null): string {
  return join(resolveStorageMountPath(volumeId), dir);
}

export function resolveThumbnailsDir(volumeId?: string | null): string {
  return resolveStorageDir('thumbnails', volumeId);
}

export function resolveThumbnailPath(fileId: string, volumeId?: string | null): string {
  return join(resolveThumbnailsDir(volumeId), `${fileId}.v2.jpg`);
}
