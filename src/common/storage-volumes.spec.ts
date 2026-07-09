export {};

const originalEnv = process.env;

const loadStorageVolumesModule = (overrides: NodeJS.ProcessEnv = {}) => {
  jest.resetModules();
  process.env = {
    ...originalEnv,
    SKIP_DOTENV: '1',
    ...overrides
  };
  return require('./storage-volumes') as typeof import('./storage-volumes');
};

describe('storage-volumes', () => {
  afterEach(() => {
    jest.resetModules();
    process.env = originalEnv;
  });

  it('normalizes env-configured volumes and promotes the first default when none is flagged', () => {
    const storageVolumes = loadStorageVolumesModule({
      STORAGE_VOLUMES: JSON.stringify([
        { id: ' disk-a ', mountPath: ' /srv/a/ ', storageType: 'LOCAL' },
        { id: 'disk-b', label: 'Disk B', mountPath: '/srv/b', storageType: 'ftp', isDefault: false }
      ])
    });

    expect(storageVolumes.getStorageVolumes()).toEqual([
      {
        id: 'disk-a',
        label: 'disk-a',
        mountPath: '/srv/a',
        isDefault: true,
        storageType: 'local'
      },
      {
        id: 'disk-b',
        label: 'Disk B',
        mountPath: '/srv/b',
        isDefault: false,
        storageType: 'ftp'
      }
    ]);
    expect(storageVolumes.getDefaultStorageVolume().id).toBe('disk-a');
    expect(storageVolumes.getStorageVolumeById('disk-b')?.storageType).toBe('ftp');
    expect(storageVolumes.resolveStorageVolume('missing').id).toBe('disk-a');
  });

  it('filters invalid env entries, falls back to nas for unknown types and caches until reset', () => {
    const storageVolumes = loadStorageVolumesModule({
      STORAGE_VOLUMES: JSON.stringify([
        { id: '', mountPath: '/srv/invalid' },
        { id: 'disk-a', mountPath: '/srv/a/', storageType: 'weird', isDefault: true },
        { id: 'disk-b', mountPath: '   ' }
      ])
    });

    const first = storageVolumes.getStorageVolumes();
    expect(first).toEqual([
      {
        id: 'disk-a',
        label: 'disk-a',
        mountPath: '/srv/a',
        isDefault: true,
        storageType: 'nas'
      }
    ]);

    process.env.STORAGE_VOLUMES = JSON.stringify([
      { id: 'disk-new', mountPath: '/srv/new', storageType: 'local', isDefault: true }
    ]);
    expect(storageVolumes.getStorageVolumes()).toBe(first);

    storageVolumes.resetStorageVolumesCache();
    expect(storageVolumes.getStorageVolumes()).toEqual([
      {
        id: 'disk-new',
        label: 'disk-new',
        mountPath: '/srv/new',
        isDefault: true,
        storageType: 'local'
      }
    ]);
  });

  it('falls back to the local default volume when env data is missing or invalid', () => {
    const invalidJson = loadStorageVolumesModule({
      STORAGE_VOLUMES: '{invalid-json'
    });
    const fallback = invalidJson.getStorageVolumes();

    expect(fallback).toEqual([
      expect.objectContaining({
        id: 'local',
        label: 'Local',
        isDefault: true,
        storageType: 'local'
      })
    ]);
    expect(invalidJson.getStorageVolumeById()).toBeUndefined();
    expect(invalidJson.resolveStorageVolume(null).id).toBe('local');

    const notArray = loadStorageVolumesModule({
      STORAGE_VOLUMES: '{"id":"disk"}'
    });
    expect(notArray.getDefaultStorageVolume().id).toBe('local');
  });

  it('covers helper fallbacks for empty mount paths and default volume resolution', () => {
    const storageVolumes = loadStorageVolumesModule({
      STORAGE_VOLUMES: JSON.stringify([
        { id: 'disk-a' },
        { id: 'disk-b', mountPath: '/srv/b', isDefault: false }
      ])
    });

    expect(storageVolumes.getStorageVolumes()).toEqual([
      {
        id: 'disk-b',
        label: 'disk-b',
        mountPath: '/srv/b',
        isDefault: true,
        storageType: 'nas'
      }
    ]);

    const singleVolumeModule = loadStorageVolumesModule({
      STORAGE_VOLUMES: JSON.stringify([
        { id: 'disk-a', mountPath: '/srv/a', isDefault: false }
      ])
    });
    expect(singleVolumeModule.getDefaultStorageVolume()).toEqual({
      id: 'disk-a',
      label: 'disk-a',
      mountPath: '/srv/a',
      isDefault: true,
      storageType: 'nas'
    });
  });
});
