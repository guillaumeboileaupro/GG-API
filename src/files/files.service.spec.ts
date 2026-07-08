import { BadRequestException } from '@nestjs/common';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { appConfig } from '../common/config';
import { FilesService } from './files.service';

function makeUpload(name: string, content: string): any {
  return {
    originalname: name,
    buffer: Buffer.from(content)
  };
}

describe('FilesService', () => {
  let service: FilesService;
  let tempRoot: string;
  let originalAllowedMimeTypes: string[];

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(join(tmpdir(), 'pc-files-'));
    appConfig.storageRoot = tempRoot;
    originalAllowedMimeTypes = [...(appConfig.filesAllowedMimeTypes || [])];
    appConfig.filesAllowedMimeTypes = [];
    service = new FilesService();
  });

  afterEach(async () => {
    appConfig.filesAllowedMimeTypes = originalAllowedMimeTypes;
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('rejects traversal paths', async () => {
    await expect(service.list('user-1', '../outside')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createFolder('user-1', 'docs/../../outside')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects absolute paths', async () => {
    await expect(service.list('user-1', '/etc')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list('user-1', 'C:\\Windows')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('handles upload, list, move and delete safely', async () => {
    await service.createFolder('user-1', 'docs');

    const upload = await service.upload('user-1', makeUpload('report.txt', 'hello world'), 'docs');
    expect(upload.ok).toBe(true);
    expect(upload.path).toBe('docs/report.txt');

    const listBeforeMove = await service.list('user-1', 'docs');
    expect(listBeforeMove.items).toHaveLength(1);
    expect(listBeforeMove.items[0]).toMatchObject({ name: 'report.txt', type: 'file' });

    const moved = await service.move('user-1', 'docs/report.txt', 'docs/report-renamed.txt');
    expect(moved).toEqual({ ok: true, path: 'docs/report-renamed.txt' });

    const download = await service.prepareDownload('user-1', 'docs/report-renamed.txt');
    const content = await fs.readFile(download.fullPath, 'utf8');
    expect(content).toBe('hello world');

    await service.deletePath('user-1', 'docs/report-renamed.txt');
    const listAfterDelete = await service.list('user-1', 'docs');
    expect(listAfterDelete.items).toHaveLength(0);
  });

  it('isolates files per user directory', async () => {
    await service.upload('user-1', makeUpload('one.txt', 'one'));
    await service.upload('user-2', makeUpload('two.txt', 'two'));

    const user1List = await service.list('user-1');
    const user2List = await service.list('user-2');

    expect(user1List.items.map((item) => item.name)).toEqual(['one.txt']);
    expect(user2List.items.map((item) => item.name)).toEqual(['two.txt']);
  });

  it('lists folders before files and covers folder item typing', async () => {
    await service.createFolder('user-1', 'docs');
    await service.upload('user-1', makeUpload('root.txt', 'root'));

    const rootList = await service.list('user-1');

    expect(rootList.items.map((item) => item.name)).toEqual(['docs', 'root.txt']);
    expect(rootList.items[0]).toMatchObject({ type: 'folder', path: 'docs' });
    expect(rootList.items[1]).toMatchObject({ type: 'file', path: 'root.txt' });
  });

  it('supports disk-backed upload payloads from multer temp files', async () => {
    await service.createFolder('user-1', 'docs');
    const tempUploadPath = join(tempRoot, 'temp-upload.txt');
    await fs.writeFile(tempUploadPath, 'from-temp-file', 'utf8');

    const upload = await service.upload(
      'user-1',
      {
        originalname: 'temp-upload.txt',
        mimetype: 'text/plain',
        size: 14,
        path: tempUploadPath
      } as any,
      'docs'
    );

    expect(upload.path).toBe('docs/temp-upload.txt');
    await expect(fs.access(tempUploadPath)).rejects.toBeDefined();

    const download = await service.prepareDownload('user-1', 'docs/temp-upload.txt');
    const content = await fs.readFile(download.fullPath, 'utf8');
    expect(content).toBe('from-temp-file');
  });

  it('rejects unsupported mime types when allow-list is configured', async () => {
    appConfig.filesAllowedMimeTypes = ['text/plain'];
    service = new FilesService();
    await expect(
      service.upload(
        'user-1',
        {
          originalname: 'photo.png',
          mimetype: 'image/png',
          buffer: Buffer.from('fake')
        } as any
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('renames uploaded files when a name collision already exists', async () => {
    await service.createFolder('user-1', 'docs');
    await service.upload('user-1', makeUpload('report.txt', 'first'), 'docs');

    const second = await service.upload('user-1', makeUpload('report.txt', 'second'), 'docs');

    expect(second.path).toBe('docs/report (1).txt');
    const names = (await service.list('user-1', 'docs')).items.map((item) => item.name);
    expect(names).toEqual(['report (1).txt', 'report.txt']);
  });

  it('rejects missing upload payloads and invalid destination paths', async () => {
    await expect(service.upload('user-1', null as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upload('user-1', makeUpload('bad\0name.txt', 'body'))).rejects.toThrow('Invalid filename');

    await service.createFolder('user-1', 'docs');
    await service.upload('user-1', makeUpload('note.txt', 'body'), 'docs');

    await expect(service.upload('user-1', makeUpload('other.txt', 'body'), 'missing')).rejects.toThrow(
      'Destination folder not found'
    );
    await expect(service.upload('user-1', makeUpload('other.txt', 'body'), 'docs/note.txt')).rejects.toThrow(
      'Destination path must be a folder'
    );
  });

  it('supports move fallback across devices and rejects destination collisions', async () => {
    await service.createFolder('user-1', 'docs');
    await service.upload('user-1', makeUpload('report.txt', 'payload'), 'docs');
    await service.upload('user-1', makeUpload('taken.txt', 'payload'), 'docs');

    const renameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('cross-device'), { code: 'EXDEV' }));

    const moved = await service.move('user-1', 'docs/report.txt', 'docs/report-moved.txt');
    expect(moved.path).toBe('docs/report-moved.txt');

    renameSpy.mockRestore();

    const movedDownload = await service.prepareDownload('user-1', 'docs/report-moved.txt');
    await expect(fs.readFile(movedDownload.fullPath, 'utf8')).resolves.toBe('payload');
    await expect(service.move('user-1', 'docs/report-moved.txt', 'docs/taken.txt')).rejects.toThrow(
      'Destination already exists'
    );
  });

  it('covers ZIP inspection and extraction flows', async () => {
    const { zipSync } = require('fflate') as {
      zipSync: (entries: Record<string, Uint8Array>) => Uint8Array;
    };

    await service.createFolder('user-1', 'archives');
    const archive = zipSync({
      'docs/hello.txt': new Uint8Array(Buffer.from('hello')),
      'docs/nested/data.json': new Uint8Array(Buffer.from('{"ok":true}'))
    });

    await service.upload(
      'user-1',
      {
        originalname: 'bundle.zip',
        mimetype: 'application/zip',
        buffer: Buffer.from(archive)
      } as any,
      'archives'
    );

    const inspected = await service.inspectZip('user-1', 'archives/bundle.zip');
    expect(inspected.entries).toEqual([
      { path: 'docs/hello.txt', size: 5 },
      { path: 'docs/nested/data.json', size: 11 }
    ]);

    const extracted = await service.extractZip('user-1', 'archives/bundle.zip', 'unzipped', ['docs/hello.txt']);
    expect(extracted).toEqual({ ok: true, destinationPath: 'unzipped', extracted: 1 });

    const saved = await service.prepareDownload('user-1', 'unzipped/docs/hello.txt');
    await expect(fs.readFile(saved.fullPath, 'utf8')).resolves.toBe('hello');
    await expect(service.prepareDownload('user-1', 'unzipped/docs/nested/data.json')).rejects.toThrow('File not found');
  });

  it('rejects invalid ZIP requests and missing upload payload content', async () => {
    await service.createFolder('user-1', 'archives');
    await service.upload(
      'user-1',
      {
        originalname: 'notes.txt',
        mimetype: 'text/plain',
        buffer: Buffer.from('plain')
      } as any,
      'archives'
    );

    await expect(service.inspectZip('user-1', 'archives/notes.txt')).rejects.toThrow('Only .zip files are supported');
    await expect(
      service.upload(
        'user-1',
        {
          originalname: 'broken.bin',
          mimetype: 'application/octet-stream'
        } as any
      )
    ).rejects.toThrow('Missing uploaded file payload');
  });

  it('rejects conflicting folders, invalid user ids and non-file downloads', async () => {
    await service.upload('user-1', makeUpload('report.txt', 'hello'));

    await expect(service.createFolder('user-1', 'report.txt')).rejects.toThrow('A file already exists at this path');
    await expect(service.list('   ')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.prepareDownload('user-1', '')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.prepareDownload('user-1', 'missing.txt')).rejects.toThrow('File not found');
    await expect(service.prepareDownload('user-1', '.')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('handles delete and move edge cases safely', async () => {
    await service.createFolder('user-1', 'docs');
    await service.createFolder('user-1', 'archive');
    await service.upload('user-1', makeUpload('report.txt', 'hello'), 'docs');

    await expect(service.move('user-1', 'docs/report.txt', 'docs/report.txt')).resolves.toEqual({
      ok: true,
      path: 'docs/report.txt'
    });
    await expect(service.move('user-1', 'docs/missing.txt', 'docs/other.txt')).rejects.toThrow('Source path not found');
    await expect(service.deletePath('user-1', 'docs/missing.txt')).rejects.toThrow('Path not found');
    await expect(service.prepareDownload('user-1', 'docs')).rejects.toThrow('Path is not a file');
    await expect(service.list('user-1', 'docs/missing-folder')).rejects.toThrow('Folder not found');

    await expect(service.deletePath('user-1', 'archive')).resolves.toEqual({
      ok: true,
      path: 'archive'
    });
    await expect(service.list('user-1', 'archive')).rejects.toThrow('Folder not found');
  });

  it('rejects symbolic links for listing-sensitive operations', async () => {
    await service.createFolder('user-1', 'docs');
    const userRoot = (service as any).getUserRoot('user-1');
    const symlinkPath = join(userRoot, 'docs', 'linked.txt');

    await fs.symlink(join(userRoot, 'missing-target.txt'), symlinkPath);

    const list = await service.list('user-1', 'docs');
    expect(list.items).toEqual([]);

    await expect(service.deletePath('user-1', 'docs/linked.txt')).rejects.toThrow('Symbolic links are not allowed');
    await expect(service.move('user-1', 'docs/linked.txt', 'docs/other.txt')).rejects.toThrow('Symbolic links are not allowed');
  });

  it('covers upload fallback, filename allocation exhaustion and mime detection helpers', async () => {
    const renameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EACCES' }));
    await expect(
      service.upload(
        'user-1',
        {
          originalname: 'temp.txt',
          mimetype: 'text/plain',
          path: join(tempRoot, 'missing-temp-file.txt')
        } as any
      )
    ).rejects.toThrow('busy');
    renameSpy.mockRestore();

    await service.createFolder('user-1', 'docs');
    const tempUploadPath = join(tempRoot, 'cross-device-upload.txt');
    await fs.writeFile(tempUploadPath, 'cross-device', 'utf8');
    const exdevRenameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('cross-device'), { code: 'EXDEV' }));
    await expect(
      service.upload(
        'user-1',
        {
          originalname: 'cross-device.txt',
          mimetype: 'text/plain',
          path: tempUploadPath
        } as any,
        'docs'
      )
    ).resolves.toEqual({ ok: true, path: 'docs/cross-device.txt' });
    await expect(fs.readFile(join(tempRoot, 'user-1', 'docs', 'cross-device.txt'), 'utf8')).resolves.toBe('cross-device');
    await expect(fs.access(tempUploadPath)).rejects.toBeDefined();
    exdevRenameSpy.mockRestore();

    jest.spyOn(fs, 'access').mockResolvedValue(undefined as any);
    await expect((service as any).resolveUniqueTargetPath(tempRoot, 'file.txt')).rejects.toThrow('Unable to allocate filename');
    jest.restoreAllMocks();

    expect((service as any).sanitizeFilename('bad<>:"/\\\\|?*.txt')).toBe('_.txt');
    expect(() => (service as any).sanitizeFilename('bad\0name.txt')).toThrow('Invalid filename');
    expect((service as any).sanitizeFilename('   ')).toBe('file');
    expect(() => (service as any).normalizeRelativePath('bad\0path', true)).toThrow('Invalid path');
    expect((service as any).normalizeRelativePath(undefined, true)).toBe('');
    expect((service as any).sanitizeUserId(' user:1 ')).toBe('user_1');
    expect((service as any).resolveUniqueTargetPath(tempRoot, 'filename')).resolves.toBe(join(tempRoot, 'filename'));
    expect((service as any).detectMimeType('photo.jpg')).toBe('image/jpeg');
    expect((service as any).detectMimeType('graphic.png')).toBe('image/png');
    expect((service as any).detectMimeType('anim.gif')).toBe('image/gif');
    expect((service as any).detectMimeType('photo.webp')).toBe('image/webp');
    expect((service as any).detectMimeType('document.pdf')).toBe('application/pdf');
    expect((service as any).detectMimeType('sheet.csv')).toBe('text/csv');
    expect((service as any).detectMimeType('data.json')).toBe('application/json');
    expect((service as any).detectMimeType('archive.zip')).toBe('application/zip');
    expect((service as any).detectMimeType('movie.mp4')).toBe('video/mp4');
    expect((service as any).detectMimeType('unknown.bin')).toBe('application/octet-stream');
  });

  it('rebuilds constructor defaults and extracts ZIPs without an explicit selection', async () => {
    const previousStorageRoot = appConfig.storageRoot;
    const previousAllowedMimeTypes = appConfig.filesAllowedMimeTypes;
    const previousZipMaxEntries = appConfig.filesMaxZipEntries;
    const previousZipMaxUncompressedBytes = appConfig.filesMaxZipUncompressedBytes;

    appConfig.storageRoot = undefined as any;
    appConfig.filesAllowedMimeTypes = undefined as any;
    appConfig.filesMaxZipEntries = undefined as any;
    appConfig.filesMaxZipUncompressedBytes = undefined as any;

    const fallbackService = new FilesService() as any;

    expect(fallbackService.storageRoot).toBe(resolve('/data'));
    expect(Array.from(fallbackService.allowedMimeTypes)).toEqual([]);
    expect(fallbackService.zipMaxEntries).toBe(4000);
    expect(fallbackService.zipMaxUncompressedBytes).toBe(524288000);

    appConfig.storageRoot = previousStorageRoot;
    appConfig.filesAllowedMimeTypes = previousAllowedMimeTypes;
    appConfig.filesMaxZipEntries = previousZipMaxEntries;
    appConfig.filesMaxZipUncompressedBytes = previousZipMaxUncompressedBytes;

    const { zipSync } = require('fflate') as {
      zipSync: (entries: Record<string, Uint8Array>) => Uint8Array;
    };
    await service.createFolder('user-1', 'archives');
    const archive = zipSync({
      'docs/hello.txt': new Uint8Array(Buffer.from('hello')),
      'docs/nested/data.json': new Uint8Array(Buffer.from('{"ok":true}'))
    });

    await service.upload(
      'user-1',
      {
        originalname: 'bundle-all.zip',
        mimetype: 'application/zip',
        buffer: Buffer.from(archive)
      } as any,
      'archives'
    );

    const extracted = await service.extractZip('user-1', 'archives/bundle-all.zip', 'unzipped-all');
    expect(extracted).toEqual({ ok: true, destinationPath: 'unzipped-all', extracted: 2 });
    await expect(service.prepareDownload('user-1', 'unzipped-all/docs/hello.txt')).resolves.toBeDefined();
    await expect(service.prepareDownload('user-1', 'unzipped-all/docs/nested/data.json')).resolves.toBeDefined();
  });

  it('opens read streams and moves folders with the EXDEV fallback', async () => {
    await service.createFolder('user-1', 'docs/nested');
    await service.upload('user-1', makeUpload('report.txt', 'hello'), 'docs/nested');

    const download = await service.prepareDownload('user-1', 'docs/nested/report.txt');
    const stream = service.openReadStream(download.fullPath);
    stream.destroy();
    expect(stream.path).toBe(download.fullPath);

    const renameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('cross-device'), { code: 'EXDEV' }));
    await expect(service.move('user-1', 'docs', 'moved-docs')).resolves.toEqual({
      ok: true,
      path: 'moved-docs'
    });
    renameSpy.mockRestore();

    await expect(service.prepareDownload('user-1', 'moved-docs/nested/report.txt')).resolves.toEqual(
      expect.objectContaining({
        filename: 'report.txt',
        mimeType: 'text/plain'
      })
    );
    await expect(service.list('user-1', 'docs')).rejects.toThrow('Folder not found');
  });

  it('rejects invalid and oversized ZIP archives and empty entry selections', async () => {
    const originalMaxUpload = appConfig.filesMaxUploadBytes;
    const originalMaxEntries = appConfig.filesMaxZipEntries;
    const originalMaxUncompressed = appConfig.filesMaxZipUncompressedBytes;
    const zipLibSpy = jest.spyOn(service as any, 'getZipLib');

    await service.createFolder('user-1', 'archives');
    await service.upload(
      'user-1',
      {
        originalname: 'bundle.zip',
        mimetype: 'application/zip',
        buffer: Buffer.from('fake-zip')
      } as any,
      'archives'
    );

    appConfig.filesMaxUploadBytes = 1;
    await expect(service.inspectZip('user-1', 'archives/bundle.zip')).rejects.toThrow('ZIP exceeds allowed size limit');
    appConfig.filesMaxUploadBytes = originalMaxUpload;

    zipLibSpy.mockReturnValue({
      unzipSync: () => ({})
    });
    await expect(service.inspectZip('user-1', 'archives/bundle.zip')).rejects.toThrow('ZIP archive is empty');

    zipLibSpy.mockReturnValue({
      unzipSync: () => ({ '../evil.txt': new Uint8Array(Buffer.from('boom')) })
    });
    await expect(service.inspectZip('user-1', 'archives/bundle.zip')).rejects.toThrow('Invalid ZIP entry path');

    appConfig.filesMaxZipEntries = 1;
    service = new FilesService();
    jest.spyOn(service as any, 'getZipLib').mockReturnValue({
      unzipSync: () => ({
        'a.txt': new Uint8Array(Buffer.from('a')),
        'b.txt': new Uint8Array(Buffer.from('b'))
      })
    });
    await expect(service.inspectZip('user-1', 'archives/bundle.zip')).rejects.toThrow('ZIP contains too many entries');

    appConfig.filesMaxZipEntries = originalMaxEntries;
    appConfig.filesMaxZipUncompressedBytes = 2;
    service = new FilesService();
    jest.spyOn(service as any, 'getZipLib').mockReturnValue({
      unzipSync: () => ({
        'big.txt': new Uint8Array(Buffer.from('toolarge'))
      })
    });
    await expect(service.inspectZip('user-1', 'archives/bundle.zip')).rejects.toThrow(
      'ZIP uncompressed size exceeds allowed limit'
    );

    appConfig.filesMaxZipUncompressedBytes = originalMaxUncompressed;
    service = new FilesService();
    jest.spyOn(service as any, 'getZipLib').mockReturnValue({
      unzipSync: () => ({
        'docs/hello.txt': new Uint8Array(Buffer.from('hello'))
      })
    });
    await expect(service.extractZip('user-1', 'archives/bundle.zip', 'out', ['   '])).resolves.toEqual({
      ok: true,
      destinationPath: 'out',
      extracted: 1
    });

    appConfig.filesMaxUploadBytes = originalMaxUpload;
    appConfig.filesMaxZipEntries = originalMaxEntries;
    appConfig.filesMaxZipUncompressedBytes = originalMaxUncompressed;
  });

  it('covers ZIP stat and read error branches for inspect and extract', async () => {
    const originalMaxUpload = appConfig.filesMaxUploadBytes;
    await service.createFolder('user-1', 'archives');
    await service.createFolder('user-1', 'archives/folder.zip');
    await service.upload(
      'user-1',
      {
        originalname: 'bundle.zip',
        mimetype: 'application/zip',
        buffer: Buffer.from('fake-zip')
      } as any,
      'archives'
    );

    await expect(service.inspectZip('user-1', 'archives/missing.zip')).rejects.toThrow('ZIP file not found');
    await expect(service.inspectZip('user-1', 'archives/folder.zip')).rejects.toThrow('Path is not a file');

    const readSpy = jest.spyOn(fs, 'readFile').mockRejectedValueOnce(new Error('gone'));
    await expect(service.inspectZip('user-1', 'archives/bundle.zip')).rejects.toThrow('ZIP file not found');
    readSpy.mockRestore();

    await expect(service.extractZip('user-1', 'archives/missing.zip')).rejects.toThrow('ZIP file not found');
    await expect(service.extractZip('user-1', 'archives/folder.zip')).rejects.toThrow('Path is not a file');

    appConfig.filesMaxUploadBytes = 1;
    await expect(service.extractZip('user-1', 'archives/bundle.zip')).rejects.toThrow('ZIP exceeds allowed size limit');
    appConfig.filesMaxUploadBytes = originalMaxUpload;

    const extractReadSpy = jest.spyOn(fs, 'readFile').mockRejectedValueOnce(new Error('gone'));
    await expect(service.extractZip('user-1', 'archives/bundle.zip')).rejects.toThrow('ZIP file not found');
    extractReadSpy.mockRestore();

    jest.spyOn(service as any, 'getZipLib').mockReturnValue({
      unzipSync: () => ({})
    });
    await expect(service.extractZip('user-1', 'archives/bundle.zip')).rejects.toThrow('ZIP archive is empty');
    jest.restoreAllMocks();
  });

  it('covers final defensive path and ZIP dependency guards', () => {
    jest.spyOn(service as any, 'normalizeRelativePath').mockReturnValue('../outside');
    expect(() => (service as any).resolveUserPath('user-1', 'ignored')).toThrow('Invalid path');
    jest.restoreAllMocks();

    try {
      jest.resetModules();
      jest.doMock('fflate', () => {
        throw new Error('missing fflate');
      });
      const { FilesService: IsolatedFilesService } = require('./files.service') as typeof import('./files.service');
      const isolated = new IsolatedFilesService();

      expect(() => (isolated as any).getZipLib()).toThrow('ZIP parsing dependency is unavailable on this server');
    } finally {
      jest.dontMock('fflate');
      jest.resetModules();
    }
  });

  it('covers remaining file helper branches directly', async () => {
    await service.createFolder('user-1', 'docs');

    const readdirSpy = jest.spyOn(fs, 'readdir').mockResolvedValueOnce([
      {
        name: 'ghost',
        isSymbolicLink: () => false,
        isDirectory: () => false,
        isFile: () => false
      } as any,
      {
        name: 'report.txt',
        isSymbolicLink: () => false,
        isDirectory: () => false,
        isFile: () => true
      } as any,
      {
        name: 'archive',
        isSymbolicLink: () => false,
        isDirectory: () => true,
        isFile: () => false
      } as any
    ]);
    const statSpy = jest.spyOn(fs, 'stat').mockResolvedValue({
      size: 1,
      mtime: new Date('2024-01-01T00:00:00.000Z')
    } as any);

    const list = await service.list('user-1', 'docs');
    expect(list.items.map((item) => item.name)).toEqual(['archive', 'report.txt']);
    readdirSpy.mockRestore();
    statSpy.mockRestore();

    await service.upload('user-1', makeUpload('report.txt', 'hello'), 'docs');
    const renameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
    await expect(service.move('user-1', 'docs/report.txt', 'docs/renamed.txt')).rejects.toThrow('denied');
    renameSpy.mockRestore();

    await service.createFolder('user-1', 'archives');
    await service.upload(
      'user-1',
      {
        originalname: 'bundle.zip',
        mimetype: 'application/zip',
        buffer: Buffer.from('fake-zip')
      } as any,
      'archives'
    );
    jest.spyOn(service as any, 'getZipLib').mockReturnValue({
      unzipSync: () => ({
        'folder/': new Uint8Array(),
        'folder/report.txt': new Uint8Array(Buffer.from('hello'))
      })
    });
    await expect(service.extractZip('user-1', 'archives/bundle.zip', 'unzipped')).resolves.toEqual({
      ok: true,
      destinationPath: 'unzipped',
      extracted: 1
    });

    expect((service as any).sanitizeFilename(undefined)).toBe('file');
    expect((service as any).normalizeZipEntryPath(undefined)).toBe('');
    expect(() => (service as any).assertZipArchiveLimits({ 'folder/': new Uint8Array(), 'file.txt': new Uint8Array([1]) })).not.toThrow();
  });
});
