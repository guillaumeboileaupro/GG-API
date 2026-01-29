import { RAW_EXTENSIONS } from './raw-develop.constants';
import { PhotoDocument } from './schemas/photo.schema';

const RAW_EXT_SET = new Set(RAW_EXTENSIONS);

function hasRawExtension(name?: string): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  const idx = lower.lastIndexOf('.');
  if (idx === -1) return false;
  const ext = lower.slice(idx + 1);
  return RAW_EXT_SET.has(ext);
}

export function isRawAsset(photo: PhotoDocument): boolean {
  if (hasRawExtension(photo.originalName) || hasRawExtension(photo.filename)) return true;
  const mime = (photo.mimeType || '').toLowerCase();
  if (mime.includes('raw')) return true;
  if (photo.exif) {
    try {
      const exifText = JSON.stringify(photo.exif).toLowerCase();
      if (exifText.includes('raw')) return true;
    } catch {
      return false;
    }
  }
  return false;
}
