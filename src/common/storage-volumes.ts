import { appConfig } from './config';

export type StorageVolumeConfig = {
  id: string;
  label: string;
  mountPath: string;
  isDefault: boolean;
  storageType: 'nas' | 'ftp' | 'local';
};

let cachedVolumes: StorageVolumeConfig[] | null = null;

export function resetStorageVolumesCache(): void {
  cachedVolumes = null;
}

function normalizeMountPath(value: string) {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

function normalizeStorageType(value: JsonValue): StorageVolumeConfig['storageType'] {
  const normalized = String(value || '').toLowerCase().trim();
  if (normalized === 'nas' || normalized === 'ftp' || normalized === 'local') return normalized;
  return 'nas';
}

function parseVolumesFromEnv(): StorageVolumeConfig[] {
  const raw = process.env.STORAGE_VOLUMES;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Array<Partial<StorageVolumeConfig>>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, index) => {
        const id = String(item.id || '').trim();
        const label = String(item.label || item.id || `Volume ${index + 1}`).trim();
        const mountPath = normalizeMountPath(String(item.mountPath || ''));
        const storageType = normalizeStorageType((item as Record<string, JsonValue>)?.storageType);
        if (!id || !mountPath) return null;
        return {
          id,
          label,
          mountPath,
          isDefault: Boolean(item.isDefault),
          storageType
        } as StorageVolumeConfig;
      })
      .filter((item): item is StorageVolumeConfig => Boolean(item));
  } catch {
    return [];
  }
}

export function getStorageVolumes(): StorageVolumeConfig[] {
  if (cachedVolumes) return cachedVolumes;

  const fromEnv = parseVolumesFromEnv();
  if (fromEnv.length) {
    const hasDefault = fromEnv.some((volume) => volume.isDefault);
    cachedVolumes = fromEnv.map((volume, index) => ({
      ...volume,
      isDefault: hasDefault ? volume.isDefault : index === 0
    }));
    return cachedVolumes;
  }

  cachedVolumes = [
    {
      id: 'local',
      label: 'Local',
      mountPath: normalizeMountPath(appConfig.storageBasePath),
      isDefault: true,
      storageType: 'local'
    }
  ];
  return cachedVolumes;
}

export function getDefaultStorageVolume(): StorageVolumeConfig {
  const volumes = getStorageVolumes();
  return volumes.find((volume) => volume.isDefault) ?? volumes[0];
}

export function getStorageVolumeById(id?: string | null): StorageVolumeConfig | undefined {
  if (!id) return undefined;
  return getStorageVolumes().find((volume) => volume.id === id);
}

export function resolveStorageVolume(id?: string | null): StorageVolumeConfig {
  const found = getStorageVolumeById(id);
  if (found) return found;
  return getDefaultStorageVolume();
}
