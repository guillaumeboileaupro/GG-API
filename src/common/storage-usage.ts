import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export type StorageUsage = {
  usedGb: number;
  totalGb: number;
  availableGb: number;
  percent: number;
};

const kbToGb = (kb: number) =>
  Number.isFinite(kb) ? Number((kb / 1024 / 1024).toFixed(2)) : 0;

export async function getStorageUsage(mountPath: string): Promise<StorageUsage | null> {
  const target = (mountPath || '').trim();
  if (!target) return null;
  try {
    const { stdout } = await execFileAsync('df', ['-kP', target]);
    const lines = stdout.trim().split('\n');
    if (lines.length < 2) return null;
    const parts = lines[1].trim().split(/\s+/);
    if (parts.length < 6) return null;
    const sizeKb = parseInt(parts[1], 10) || 0;
    const usedKb = parseInt(parts[2], 10) || 0;
    const availableKb = parseInt(parts[3], 10) || 0;
    const totalGb = kbToGb(sizeKb);
    const usedGb = kbToGb(usedKb);
    const availableGb = kbToGb(availableKb);
    const percent = totalGb ? Math.round((usedGb / totalGb) * 100) : 0;
    return { usedGb, totalGb, availableGb, percent };
  } catch {
    return null;
  }
}
