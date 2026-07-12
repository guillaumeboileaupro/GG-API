import { BadRequestException } from '@nestjs/common';
import { join, relative, resolve } from 'path';
import { resolveStorageVolume } from './storage-volumes';

export function resolveStorageMountPath(volumeId?: string | null): string {
  return resolve(resolveStorageVolume(volumeId).mountPath);
}

export function resolveStoragePath(storageKey: string, volumeId?: string | null): string {
  return resolveStorageChildPath(resolveStorageMountPath(volumeId), storageKey, 'storageKey');
}

export function resolveStorageDir(dir: string, volumeId?: string | null): string {
  return resolveStorageChildPath(resolveStorageMountPath(volumeId), dir, 'directory');
}

export function resolveThumbnailsDir(volumeId?: string | null): string {
  return resolveStorageDir('thumbnails', volumeId);
}

export function resolveThumbnailPath(fileId: string, volumeId?: string | null): string {
  return join(resolveThumbnailsDir(volumeId), `${fileId}.v2.jpg`);
}

function resolveStorageChildPath(basePath: string, childPath: string, label: string): string {
  const base = resolve(basePath);
  const target = resolve(base, String(childPath || ''));
  const rel = relative(base, target);

  if (rel === '' || (!rel.startsWith('..') && rel !== '..')) {
    return target;
  }

  throw new BadRequestException(`Invalid ${label}`);
}
