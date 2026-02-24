import { resetStorageVolumesCache } from './storage-volumes';
import {
  getStorageRedundancyFallbackVolumes,
  getStorageRedundancyVolumeIds,
  getStorageRedundancyWriteVolumes,
  isStorageRedundancyEnabled
} from './storage-redundancy';

describe('storage redundancy config', () => {
  const snapshot = {
    STORAGE_VOLUMES: process.env.STORAGE_VOLUMES,
    STORAGE_REDUNDANCY_ENABLED: process.env.STORAGE_REDUNDANCY_ENABLED,
    STORAGE_REDUNDANCY_VOLUMES: process.env.STORAGE_REDUNDANCY_VOLUMES,
    STORAGE_REDUNDANCY_PRIMARY_VOLUME: process.env.STORAGE_REDUNDANCY_PRIMARY_VOLUME,
    STORAGE_REDUNDANCY_MIRROR_VOLUMES: process.env.STORAGE_REDUNDANCY_MIRROR_VOLUMES
  };

  beforeEach(() => {
    process.env.STORAGE_VOLUMES = JSON.stringify([
      { id: 'disk1', label: 'Disk 1', mountPath: '/data/disk1', isDefault: true, storageType: 'nas' },
      { id: 'disk2', label: 'Disk 2', mountPath: '/data/disk2', isDefault: false, storageType: 'nas' },
      { id: 'local', label: 'Local', mountPath: '/data', isDefault: false, storageType: 'local' }
    ]);
    process.env.STORAGE_REDUNDANCY_ENABLED = 'true';
    process.env.STORAGE_REDUNDANCY_PRIMARY_VOLUME = 'disk1';
    process.env.STORAGE_REDUNDANCY_MIRROR_VOLUMES = 'disk2,local';
    delete process.env.STORAGE_REDUNDANCY_VOLUMES;
    resetStorageVolumesCache();
  });

  afterEach(() => {
    process.env.STORAGE_VOLUMES = snapshot.STORAGE_VOLUMES;
    process.env.STORAGE_REDUNDANCY_ENABLED = snapshot.STORAGE_REDUNDANCY_ENABLED;
    process.env.STORAGE_REDUNDANCY_VOLUMES = snapshot.STORAGE_REDUNDANCY_VOLUMES;
    process.env.STORAGE_REDUNDANCY_PRIMARY_VOLUME = snapshot.STORAGE_REDUNDANCY_PRIMARY_VOLUME;
    process.env.STORAGE_REDUNDANCY_MIRROR_VOLUMES = snapshot.STORAGE_REDUNDANCY_MIRROR_VOLUMES;
    resetStorageVolumesCache();
  });

  it('enables mirror mode when at least two valid volumes are configured', () => {
    expect(isStorageRedundancyEnabled()).toBe(true);
    expect(getStorageRedundancyVolumeIds()).toEqual(['disk1', 'disk2', 'local']);
    expect(getStorageRedundancyWriteVolumes('disk1')).toEqual(['disk1', 'disk2', 'local']);
    expect(getStorageRedundancyFallbackVolumes('disk1')).toEqual(['disk2', 'local']);
  });

  it('falls back to default volume when unknown volume id is provided', () => {
    expect(getStorageRedundancyWriteVolumes('unknown')).toEqual(['disk1', 'disk2', 'local']);
    expect(getStorageRedundancyFallbackVolumes('unknown')).toEqual(['disk2', 'local']);
  });

  it('supports explicit redundancy volume list', () => {
    process.env.STORAGE_REDUNDANCY_VOLUMES = 'disk1,disk2';
    expect(getStorageRedundancyVolumeIds()).toEqual(['disk1', 'disk2']);
    expect(getStorageRedundancyFallbackVolumes('disk2')).toEqual(['disk1']);
  });

  it('can disable redundancy explicitly', () => {
    process.env.STORAGE_REDUNDANCY_ENABLED = 'false';
    expect(isStorageRedundancyEnabled()).toBe(false);
    expect(getStorageRedundancyVolumeIds()).toEqual([]);
    expect(getStorageRedundancyWriteVolumes('disk1')).toEqual(['disk1']);
    expect(getStorageRedundancyFallbackVolumes('disk1')).toEqual([]);
  });
});
