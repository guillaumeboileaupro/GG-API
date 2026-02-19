import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException
} from '@nestjs/common';
import { Dirent, createReadStream, promises as fs } from 'fs';
import { basename, dirname, extname, resolve, sep } from 'path';
import { appConfig } from '../common/config';

export type UserFileItem = {
  name: string;
  path: string;
  type: 'file' | 'folder';
  size?: number;
  updatedAt?: string;
};

@Injectable()
export class FilesService {
  private readonly storageRoot = resolve(appConfig.storageRoot || '/data');
  private readonly allowedMimeTypes = new Set(
    (appConfig.filesAllowedMimeTypes || []).map((value) => value.trim().toLowerCase()).filter(Boolean)
  );
  private readonly zipMaxEntries = Math.max(1, appConfig.filesMaxZipEntries || 4000);
  private readonly zipMaxUncompressedBytes = Math.max(1, appConfig.filesMaxZipUncompressedBytes || 524288000);

  async list(userId: string, path?: string): Promise<{ path: string; items: UserFileItem[] }> {
    await this.ensureUserRoot(userId);
    const { normalizedPath, fullPath } = this.resolveUserPath(userId, path || '');

    let entries: Dirent[];
    try {
      entries = await fs.readdir(fullPath, { withFileTypes: true });
    } catch {
      throw new NotFoundException('Folder not found');
    }

    const items: UserFileItem[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (!entry.isDirectory() && !entry.isFile()) continue;

      const relativePath = normalizedPath ? `${normalizedPath}/${entry.name}` : entry.name;
      const absolutePath = this.resolveUserPath(userId, relativePath).fullPath;

      const item: UserFileItem = {
        name: entry.name,
        path: relativePath,
        type: entry.isDirectory() ? 'folder' : 'file'
      };

      if (entry.isFile()) {
        try {
          const stats = await fs.stat(absolutePath);
          item.size = stats.size;
          item.updatedAt = stats.mtime?.toISOString();
        } catch {
          // Ignore race conditions where entry disappears during listing.
        }
      }

      items.push(item);
    }

    items.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return { path: normalizedPath, items };
  }

  async upload(userId: string, file: Express.Multer.File, path?: string): Promise<{ ok: true; path: string }> {
    if (!file) {
      throw new BadRequestException('file is required');
    }
    if (file.originalname?.includes('\0')) {
      throw new BadRequestException('Invalid filename');
    }
    const mimeType = (file.mimetype || '').trim().toLowerCase();
    if (this.allowedMimeTypes.size > 0 && (!mimeType || !this.allowedMimeTypes.has(mimeType))) {
      throw new BadRequestException('Unsupported file type');
    }

    await this.ensureUserRoot(userId);
    const { fullPath: destinationDir } = this.resolveUserPath(userId, path || '');

    let destinationDirStats;
    try {
      destinationDirStats = await fs.stat(destinationDir);
    } catch {
      throw new NotFoundException('Destination folder not found');
    }
    if (!destinationDirStats.isDirectory()) {
      throw new BadRequestException('Destination path must be a folder');
    }

    const safeName = this.sanitizeFilename(file.originalname);
    const targetPath = await this.resolveUniqueTargetPath(destinationDir, safeName);

    await this.persistUploadedFile(file, targetPath);

    const userRoot = this.getUserRoot(userId);
    const savedPath = this.toRelativePath(userRoot, targetPath);

    return { ok: true, path: savedPath };
  }

  async createFolder(userId: string, path: string): Promise<{ ok: true; path: string }> {
    await this.ensureUserRoot(userId);
    const normalizedPath = this.normalizeRelativePath(path, false);
    const { fullPath } = this.resolveUserPath(userId, normalizedPath);

    let existingStats;
    try {
      existingStats = await fs.stat(fullPath);
    } catch {
      existingStats = null;
    }

    if (existingStats?.isFile()) {
      throw new ConflictException('A file already exists at this path');
    }

    await fs.mkdir(fullPath, { recursive: true });

    return { ok: true, path: normalizedPath };
  }

  async deletePath(userId: string, path: string): Promise<{ ok: true; path: string }> {
    await this.ensureUserRoot(userId);
    const normalizedPath = this.normalizeRelativePath(path, false);
    const { fullPath } = this.resolveUserPath(userId, normalizedPath);

    let stats;
    try {
      stats = await fs.lstat(fullPath);
    } catch {
      throw new NotFoundException('Path not found');
    }

    if (stats.isSymbolicLink()) {
      throw new BadRequestException('Symbolic links are not allowed');
    }

    if (stats.isDirectory()) {
      await fs.rm(fullPath, { recursive: true, force: false });
    } else {
      await fs.unlink(fullPath);
    }

    return { ok: true, path: normalizedPath };
  }

  async move(userId: string, fromPath: string, toPath: string): Promise<{ ok: true; path: string }> {
    await this.ensureUserRoot(userId);

    const normalizedFrom = this.normalizeRelativePath(fromPath, false);
    const normalizedTo = this.normalizeRelativePath(toPath, false);

    if (normalizedFrom === normalizedTo) {
      return { ok: true, path: normalizedTo };
    }

    const from = this.resolveUserPath(userId, normalizedFrom).fullPath;
    const to = this.resolveUserPath(userId, normalizedTo).fullPath;

    let fromStats;
    try {
      fromStats = await fs.lstat(from);
    } catch {
      throw new NotFoundException('Source path not found');
    }

    if (fromStats.isSymbolicLink()) {
      throw new BadRequestException('Symbolic links are not allowed');
    }

    try {
      await fs.lstat(to);
      throw new ConflictException('Destination already exists');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }

    await fs.mkdir(dirname(to), { recursive: true });

    try {
      await fs.rename(from, to);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== 'EXDEV') throw err;

      await fs.cp(from, to, { recursive: true, force: false });
      if (fromStats.isDirectory()) {
        await fs.rm(from, { recursive: true, force: false });
      } else {
        await fs.unlink(from);
      }
    }

    return { ok: true, path: normalizedTo };
  }

  async prepareDownload(userId: string, path: string): Promise<{
    fullPath: string;
    filename: string;
    mimeType: string;
  }> {
    await this.ensureUserRoot(userId);
    const normalizedPath = this.normalizeRelativePath(path, false);
    const { fullPath } = this.resolveUserPath(userId, normalizedPath);

    let stats;
    try {
      stats = await fs.stat(fullPath);
    } catch {
      throw new NotFoundException('File not found');
    }

    if (!stats.isFile()) {
      throw new BadRequestException('Path is not a file');
    }

    const filename = basename(normalizedPath);

    return {
      fullPath,
      filename,
      mimeType: this.detectMimeType(filename)
    };
  }

  openReadStream(fullPath: string) {
    return createReadStream(fullPath);
  }

  async inspectZip(userId: string, zipPath: string): Promise<{
    zipPath: string;
    entries: Array<{ path: string; size: number }>;
  }> {
    await this.ensureUserRoot(userId);
    const normalizedZipPath = this.normalizeRelativePath(zipPath, false);
    const { fullPath } = this.resolveUserPath(userId, normalizedZipPath);
    this.assertZipPath(normalizedZipPath);

    let stats;
    try {
      stats = await fs.stat(fullPath);
    } catch {
      throw new NotFoundException('ZIP file not found');
    }
    if (!stats.isFile()) {
      throw new BadRequestException('Path is not a file');
    }
    if (stats.size > appConfig.filesMaxUploadBytes) {
      throw new BadRequestException('ZIP exceeds allowed size limit');
    }

    let data: Buffer;
    try {
      data = await fs.readFile(fullPath);
    } catch {
      throw new NotFoundException('ZIP file not found');
    }

    const zipLib = this.getZipLib();
    const archive = zipLib.unzipSync(new Uint8Array(data));
    this.assertZipArchiveLimits(archive);
    const entries = Object.entries(archive)
      .filter(([entryPath]) => !entryPath.endsWith('/'))
      .map(([entryPath, content]) => ({
        path: this.normalizeZipEntryPath(entryPath),
        size: content.byteLength
      }))
      .filter((item) => item.path)
      .sort((a, b) => a.path.localeCompare(b.path));

    if (!entries.length) {
      throw new BadRequestException('ZIP archive is empty');
    }

    return {
      zipPath: normalizedZipPath,
      entries
    };
  }

  async extractZip(
    userId: string,
    zipPath: string,
    destinationPath?: string,
    entries?: string[]
  ): Promise<{ ok: true; destinationPath: string; extracted: number }> {
    await this.ensureUserRoot(userId);
    const normalizedZipPath = this.normalizeRelativePath(zipPath, false);
    const normalizedDestinationPath = this.normalizeRelativePath(destinationPath || dirname(normalizedZipPath), true);
    const { fullPath: zipFullPath } = this.resolveUserPath(userId, normalizedZipPath);
    this.assertZipPath(normalizedZipPath);

    const { fullPath: destinationFullPath } = this.resolveUserPath(userId, normalizedDestinationPath);
    await fs.mkdir(destinationFullPath, { recursive: true });

    let zipStats;
    try {
      zipStats = await fs.stat(zipFullPath);
    } catch {
      throw new NotFoundException('ZIP file not found');
    }
    if (!zipStats.isFile()) {
      throw new BadRequestException('Path is not a file');
    }
    if (zipStats.size > appConfig.filesMaxUploadBytes) {
      throw new BadRequestException('ZIP exceeds allowed size limit');
    }

    let data: Buffer;
    try {
      data = await fs.readFile(zipFullPath);
    } catch {
      throw new NotFoundException('ZIP file not found');
    }

    const zipLib = this.getZipLib();
    const archive = zipLib.unzipSync(new Uint8Array(data));
    this.assertZipArchiveLimits(archive);
    const allEntryNames = Object.keys(archive)
      .filter((entryPath) => !entryPath.endsWith('/'))
      .map((entryPath) => this.normalizeZipEntryPath(entryPath))
      .filter(Boolean);

    if (!allEntryNames.length) {
      throw new BadRequestException('ZIP archive is empty');
    }

    const requested = (entries || []).map((entry) => this.normalizeZipEntryPath(entry)).filter(Boolean);
    const selected = requested.length ? requested : allEntryNames;
    const selectedSet = new Set(selected);
    let extracted = 0;

    for (const originalEntryPath of Object.keys(archive)) {
      if (originalEntryPath.endsWith('/')) continue;
      const safeEntryPath = this.normalizeZipEntryPath(originalEntryPath);
      if (!safeEntryPath || !selectedSet.has(safeEntryPath)) continue;

      const content = archive[originalEntryPath];
      const parts = safeEntryPath.split('/');
      const fileName = parts.pop();
      if (!fileName) continue;
      const relativeDir = parts.join('/');
      const targetDir = resolve(destinationFullPath, relativeDir);
      await fs.mkdir(targetDir, { recursive: true });
      const targetPath = await this.resolveUniqueTargetPath(targetDir, fileName);
      await fs.writeFile(targetPath, content);
      extracted += 1;
    }

    return {
      ok: true,
      destinationPath: normalizedDestinationPath,
      extracted
    };
  }

  private async ensureUserRoot(userId: string): Promise<string> {
    const root = this.getUserRoot(userId);
    await fs.mkdir(root, { recursive: true });
    return root;
  }

  private getUserRoot(userId: string): string {
    const safeUserId = this.sanitizeUserId(userId);
    return resolve(this.storageRoot, safeUserId);
  }

  private resolveUserPath(userId: string, relativePath: string): { userRoot: string; normalizedPath: string; fullPath: string } {
    const userRoot = this.getUserRoot(userId);
    const normalizedPath = this.normalizeRelativePath(relativePath, true);
    const fullPath = resolve(userRoot, normalizedPath);

    if (fullPath !== userRoot && !fullPath.startsWith(userRoot + sep)) {
      throw new BadRequestException('Invalid path');
    }

    return { userRoot, normalizedPath, fullPath };
  }

  private normalizeRelativePath(value: string | undefined, allowEmpty: boolean): string {
    const raw = (value || '').trim();
    if (!raw) {
      if (allowEmpty) return '';
      throw new BadRequestException('path is required');
    }
    if (raw.includes('\0')) {
      throw new BadRequestException('Invalid path');
    }

    if (raw.startsWith('/') || raw.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(raw)) {
      throw new BadRequestException('Invalid path');
    }

    const cleaned = raw.replace(/\\/g, '/');
    const segments = cleaned.split('/').filter((segment) => segment && segment !== '.');

    if (!segments.length) {
      if (allowEmpty) return '';
      throw new BadRequestException('path is required');
    }

    if (segments.some((segment) => segment === '..')) {
      throw new BadRequestException('Invalid path');
    }

    return segments.join('/');
  }

  private sanitizeUserId(userId: string): string {
    const normalized = userId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!normalized) {
      throw new BadRequestException('Invalid user id');
    }
    return normalized;
  }

  private sanitizeFilename(filename: string): string {
    const base = basename(filename || '');
    if (base.includes('\0')) {
      throw new BadRequestException('Invalid filename');
    }
    const cleaned = base
      .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_')
      .trim();

    return cleaned || 'file';
  }

  private async resolveUniqueTargetPath(directory: string, filename: string): Promise<string> {
    const ext = extname(filename);
    const name = ext ? filename.slice(0, -ext.length) : filename;

    let attempt = 0;
    while (attempt < 1000) {
      const suffix = attempt === 0 ? '' : ` (${attempt})`;
      const candidate = resolve(directory, `${name}${suffix}${ext}`);
      try {
        await fs.access(candidate);
        attempt += 1;
      } catch {
        return candidate;
      }
    }

    throw new ConflictException('Unable to allocate filename');
  }

  private async persistUploadedFile(file: Express.Multer.File, targetPath: string): Promise<void> {
    if (file.path) {
      try {
        await fs.rename(file.path, targetPath);
        return;
      } catch (error) {
        const err = error as NodeJS.ErrnoException;
        if (err.code !== 'EXDEV') throw err;
        await fs.copyFile(file.path, targetPath);
        await fs.unlink(file.path).catch(() => undefined);
        return;
      }
    }

    if (file.buffer) {
      await fs.writeFile(targetPath, file.buffer);
      return;
    }

    throw new BadRequestException('Missing uploaded file payload');
  }

  private toRelativePath(root: string, fullPath: string): string {
    const withoutRoot = fullPath.slice(root.length).replace(/^[/\\]+/, '');
    return withoutRoot.replace(/\\/g, '/');
  }

  private detectMimeType(filename: string): string {
    const ext = extname(filename).toLowerCase();
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.png') return 'image/png';
    if (ext === '.gif') return 'image/gif';
    if (ext === '.webp') return 'image/webp';
    if (ext === '.pdf') return 'application/pdf';
    if (ext === '.txt') return 'text/plain';
    if (ext === '.csv') return 'text/csv';
    if (ext === '.json') return 'application/json';
    if (ext === '.zip') return 'application/zip';
    if (ext === '.mp4') return 'video/mp4';
    return 'application/octet-stream';
  }

  private assertZipPath(path: string) {
    if (extname(path).toLowerCase() !== '.zip') {
      throw new BadRequestException('Only .zip files are supported');
    }
  }

  private normalizeZipEntryPath(entryPath: string): string {
    const cleaned = (entryPath || '').replace(/\\/g, '/').trim();
    const parts = cleaned.split('/').filter(Boolean);
    if (!parts.length) return '';
    if (parts.some((segment) => segment === '.' || segment === '..' || segment.includes('\0'))) {
      throw new BadRequestException('Invalid ZIP entry path');
    }
    return parts.join('/');
  }

  private getZipLib(): {
    unzipSync: (buffer: Uint8Array) => Record<string, Uint8Array>;
  } {
    try {
      return require('fflate') as {
        unzipSync: (buffer: Uint8Array) => Record<string, Uint8Array>;
      };
    } catch (_error) {
      throw new InternalServerErrorException('ZIP parsing dependency is unavailable on this server');
    }
  }

  private assertZipArchiveLimits(archive: Record<string, Uint8Array>): void {
    let filesCount = 0;
    let totalUncompressedBytes = 0;
    for (const [entryPath, content] of Object.entries(archive)) {
      if (entryPath.endsWith('/')) continue;
      filesCount += 1;
      totalUncompressedBytes += content.byteLength;
      if (filesCount > this.zipMaxEntries) {
        throw new BadRequestException('ZIP contains too many entries');
      }
      if (totalUncompressedBytes > this.zipMaxUncompressedBytes) {
        throw new BadRequestException('ZIP uncompressed size exceeds allowed limit');
      }
    }
  }
}
