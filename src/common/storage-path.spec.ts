import { resolveStorageDir, resolveStorageMountPath, resolveStoragePath, resolveThumbnailPath, resolveThumbnailsDir } from './storage-path';
import { resetStorageVolumesCache } from './storage-volumes';
import { BadRequestException } from '@nestjs/common';

describe('storage-path helpers', () => {
  const previousStorageVolumes = process.env.STORAGE_VOLUMES;

  beforeEach(() => {
    process.env.STORAGE_VOLUMES = JSON.stringify([
      {
        id: 'disk-a',
        label: 'Disk A',
        mountPath: '/srv/storage-a',
        isDefault: true,
        storageType: 'local'
      }
    ]);
    resetStorageVolumesCache();
  });

  afterEach(() => {
    if (previousStorageVolumes === undefined) {
      delete process.env.STORAGE_VOLUMES;
    } else {
      process.env.STORAGE_VOLUMES = previousStorageVolumes;
    }
    resetStorageVolumesCache();
  });

  it('resolves storage helper paths from the configured mount point', () => {
    expect(resolveStorageMountPath('disk-a')).toBe('/srv/storage-a');
    expect(resolveStoragePath('user-1/docs/report.txt', 'disk-a')).toBe('/srv/storage-a/user-1/docs/report.txt');
    expect(resolveStorageDir('thumbnails', 'disk-a')).toBe('/srv/storage-a/thumbnails');
    expect(resolveThumbnailsDir('disk-a')).toBe('/srv/storage-a/thumbnails');
    expect(resolveThumbnailPath('file-123', 'disk-a')).toBe('/srv/storage-a/thumbnails/file-123.v2.jpg');
  });

  it('rejects traversal-like paths outside the configured mount point', () => {
    expect(() => resolveStoragePath('../etc/passwd', 'disk-a')).toThrow(BadRequestException);
    expect(() => resolveStoragePath('/etc/passwd', 'disk-a')).toThrow(BadRequestException);
    expect(() => resolveStorageDir('../../outside', 'disk-a')).toThrow(BadRequestException);
  });
});
