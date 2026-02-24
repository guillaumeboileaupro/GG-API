import { getStorageVolumeById, resolveStorageVolume } from './storage-volumes';

const toBool = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
};

const parseVolumeIds = (value: string | undefined): string[] =>
  Array.from(
    new Set(
      String(value || '')
        .split(/[,\s]+/)
        .map((id) => id.trim())
        .filter(Boolean)
    )
  );

const resolveConfiguredRedundancyVolumes = (): string[] => {
  const explicit = parseVolumeIds(process.env.STORAGE_REDUNDANCY_VOLUMES);
  const primary = String(process.env.STORAGE_REDUNDANCY_PRIMARY_VOLUME || '').trim();
  const mirrors = parseVolumeIds(process.env.STORAGE_REDUNDANCY_MIRROR_VOLUMES);
  const merged = explicit.length ? explicit : [primary, ...mirrors].filter(Boolean);
  if (!merged.length) return [];

  return merged.filter((id) => Boolean(getStorageVolumeById(id)));
};

export function isStorageRedundancyEnabled(): boolean {
  const hasConfiguredVolumes = resolveConfiguredRedundancyVolumes().length >= 2;
  return toBool(process.env.STORAGE_REDUNDANCY_ENABLED, hasConfiguredVolumes);
}

export function getStorageRedundancyVolumeIds(): string[] {
  if (!isStorageRedundancyEnabled()) return [];
  const volumes = resolveConfiguredRedundancyVolumes();
  return volumes.length >= 2 ? volumes : [];
}

export function getStorageRedundancyWriteVolumes(volumeId?: string | null): string[] {
  const selected = resolveStorageVolume(volumeId).id;
  const configured = getStorageRedundancyVolumeIds();
  if (!configured.length || !configured.includes(selected)) {
    return [selected];
  }
  return configured;
}

export function getStorageRedundancyFallbackVolumes(volumeId?: string | null): string[] {
  const selected = resolveStorageVolume(volumeId).id;
  const configured = getStorageRedundancyVolumeIds();
  if (!configured.length || !configured.includes(selected)) {
    return [];
  }
  return configured.filter((id) => id !== selected);
}
