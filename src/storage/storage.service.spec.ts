import { BadRequestException, NotFoundException } from '@nestjs/common';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { resetStorageVolumesCache } from '../common/storage-volumes';
import { StorageService } from './storage.service';

type QueryResult<T> = { exec: () => Promise<T> };

function query<T>(value: T): QueryResult<T> {
  return { exec: async () => value };
}

describe('StorageService owner scope', () => {
  let tempRoot: string;
  let service: StorageService;
  let previousStorageVolumes: string | undefined;
  const userA = '507f1f77bcf86cd799439011';
  const userB = '507f1f77bcf86cd799439012';

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(join(tmpdir(), 'pc-storage-'));
    previousStorageVolumes = process.env.STORAGE_VOLUMES;
    process.env.STORAGE_VOLUMES = JSON.stringify([
      {
        id: 'local',
        label: 'Local',
        mountPath: tempRoot,
        isDefault: true,
        storageType: 'local'
      }
    ]);
    resetStorageVolumesCache();

    const fileModel = {
      find: jest.fn(() => query([]))
    };
    const photoModel = {
      find: jest.fn(() => query([]))
    };

    service = new StorageService(fileModel as any, photoModel as any);
  });

  afterEach(async () => {
    if (previousStorageVolumes === undefined) {
      delete process.env.STORAGE_VOLUMES;
    } else {
      process.env.STORAGE_VOLUMES = previousStorageVolumes;
    }
    resetStorageVolumesCache();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('isolates filesystem paths by owner', async () => {
    await service.createFolder(userA, 'local', '', 'docs');
    await service.uploadFiles(userA, 'local', 'docs', [
      {
        originalname: 'report.txt',
        mimetype: 'text/plain',
        size: 5,
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    const ownerList = await service.listEntries(userA, 'local', 'docs');
    expect(ownerList).toHaveLength(1);
    expect(ownerList[0].name).toBe('report.txt');

    await expect(service.listEntries(userB, 'local', 'docs')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.openFile(userB, 'local', 'docs/report.txt')).rejects.toBeInstanceOf(NotFoundException);

    const ownerPath = join(tempRoot, userA, 'docs', 'report.txt');
    const intruderPath = join(tempRoot, userB, 'docs', 'report.txt');
    await expect(fs.access(ownerPath)).resolves.toBeUndefined();
    await expect(fs.access(intruderPath)).rejects.toBeDefined();
  });
});

describe('StorageService redundancy fallback', () => {
  let tempRoot: string;
  let service: StorageService;
  let previousStorageVolumes: string | undefined;
  let previousRedundancyEnabled: string | undefined;
  let previousRedundancyPrimary: string | undefined;
  let previousRedundancyMirrors: string | undefined;
  const userA = '507f1f77bcf86cd799439011';

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(join(tmpdir(), 'pc-storage-red-'));
    previousStorageVolumes = process.env.STORAGE_VOLUMES;
    previousRedundancyEnabled = process.env.STORAGE_REDUNDANCY_ENABLED;
    previousRedundancyPrimary = process.env.STORAGE_REDUNDANCY_PRIMARY_VOLUME;
    previousRedundancyMirrors = process.env.STORAGE_REDUNDANCY_MIRROR_VOLUMES;

    process.env.STORAGE_VOLUMES = JSON.stringify([
      {
        id: 'disk1',
        label: 'Disk 1',
        mountPath: join(tempRoot, 'disk1'),
        isDefault: true,
        storageType: 'nas'
      },
      {
        id: 'disk2',
        label: 'Disk 2',
        mountPath: join(tempRoot, 'disk2'),
        isDefault: false,
        storageType: 'nas'
      }
    ]);
    process.env.STORAGE_REDUNDANCY_ENABLED = 'true';
    process.env.STORAGE_REDUNDANCY_PRIMARY_VOLUME = 'disk1';
    process.env.STORAGE_REDUNDANCY_MIRROR_VOLUMES = 'disk2';
    resetStorageVolumesCache();

    const fileModel = {
      find: jest.fn(() => query([]))
    };
    const photoModel = {
      find: jest.fn(() => query([]))
    };
    service = new StorageService(fileModel as any, photoModel as any);
  });

  afterEach(async () => {
    if (previousStorageVolumes === undefined) {
      delete process.env.STORAGE_VOLUMES;
    } else {
      process.env.STORAGE_VOLUMES = previousStorageVolumes;
    }
    if (previousRedundancyEnabled === undefined) {
      delete process.env.STORAGE_REDUNDANCY_ENABLED;
    } else {
      process.env.STORAGE_REDUNDANCY_ENABLED = previousRedundancyEnabled;
    }
    if (previousRedundancyPrimary === undefined) {
      delete process.env.STORAGE_REDUNDANCY_PRIMARY_VOLUME;
    } else {
      process.env.STORAGE_REDUNDANCY_PRIMARY_VOLUME = previousRedundancyPrimary;
    }
    if (previousRedundancyMirrors === undefined) {
      delete process.env.STORAGE_REDUNDANCY_MIRROR_VOLUMES;
    } else {
      process.env.STORAGE_REDUNDANCY_MIRROR_VOLUMES = previousRedundancyMirrors;
    }
    resetStorageVolumesCache();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('writes uploads to mirror volume and can read from mirror when primary is missing', async () => {
    await service.createFolder(userA, 'disk1', '', 'docs');
    await service.uploadFiles(userA, 'disk1', 'docs', [
      {
        originalname: 'report.txt',
        mimetype: 'text/plain',
        size: 5,
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    const primaryPath = join(tempRoot, 'disk1', userA, 'docs', 'report.txt');
    const mirrorPath = join(tempRoot, 'disk2', userA, 'docs', 'report.txt');
    await expect(fs.access(primaryPath)).resolves.toBeUndefined();
    await expect(fs.access(mirrorPath)).resolves.toBeUndefined();

    await fs.unlink(primaryPath);
    const opened = await service.openFile(userA, 'disk1', 'docs/report.txt');
    expect(opened.fullPath).toBe(mirrorPath);
  });

  it('mirrors move and delete operations across redundancy volumes', async () => {
    await service.createFolder(userA, 'disk1', '', 'docs');
    await service.createFolder(userA, 'disk1', 'docs', 'nested');
    await service.uploadFiles(userA, 'disk1', 'docs/nested', [
      {
        originalname: 'report.txt',
        mimetype: 'text/plain',
        size: 5,
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    await expect(service.moveItem(userA, 'disk1', 'docs/nested/report.txt', 'docs/report-moved.txt')).resolves.toEqual({
      ok: true,
      path: 'docs/report-moved.txt'
    });

    await expect(fs.readFile(join(tempRoot, 'disk1', userA, 'docs', 'report-moved.txt'), 'utf8')).resolves.toBe('hello');
    await expect(fs.readFile(join(tempRoot, 'disk2', userA, 'docs', 'report-moved.txt'), 'utf8')).resolves.toBe('hello');
    await expect(fs.access(join(tempRoot, 'disk2', userA, 'docs', 'nested', 'report.txt'))).rejects.toBeDefined();

    await expect(service.deleteItem(userA, 'disk1', 'docs')).resolves.toEqual({
      ok: true,
      path: 'docs'
    });
    await expect(fs.access(join(tempRoot, 'disk1', userA, 'docs'))).rejects.toBeDefined();
    await expect(fs.access(join(tempRoot, 'disk2', userA, 'docs'))).rejects.toBeDefined();
  });
});

describe('StorageService behaviors', () => {
  let tempRoot: string;
  let service: StorageService;
  let previousStorageVolumes: string | undefined;
  const ownerId = '507f1f77bcf86cd799439011';
  const existingFolderId = '507f1f77bcf86cd799439101';
  const createdFileId = '507f1f77bcf86cd799439102';
  let fileModel: any;
  let photoModel: any;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(join(tmpdir(), 'pc-storage-behavior-'));
    previousStorageVolumes = process.env.STORAGE_VOLUMES;
    process.env.STORAGE_VOLUMES = JSON.stringify([
      {
        id: 'local',
        label: 'Local',
        mountPath: tempRoot,
        isDefault: true,
        storageType: 'local'
      }
    ]);
    resetStorageVolumesCache();

    fileModel = jest.fn().mockImplementation((payload) => ({
      ...payload,
      _id: createdFileId,
      save: jest.fn().mockResolvedValue({
        ...payload,
        _id: createdFileId
      })
    }));
    fileModel.find = jest.fn(() => query([]));
    fileModel.findOne = jest.fn(() => query(null));

    photoModel = {
      find: jest.fn(() => query([]))
    };

    service = new StorageService(fileModel, photoModel as any);
  });

  afterEach(async () => {
    if (previousStorageVolumes === undefined) {
      delete process.env.STORAGE_VOLUMES;
    } else {
      process.env.STORAGE_VOLUMES = previousStorageVolumes;
    }
    resetStorageVolumesCache();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('sanitizes nested upload paths and allocates unique names', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    const results = await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'nested/report.txt',
        size: 5,
        buffer: Buffer.from('hello')
      } as Express.Multer.File,
      {
        originalname: 'nested/report.txt',
        size: 7,
        buffer: Buffer.from('goodbye')
      } as Express.Multer.File
    ]);

    expect(results.map((item) => item.path)).toEqual(['docs/nested/report.txt', 'docs/nested/report (1).txt']);

    const firstSaved = join(tempRoot, ownerId, 'docs', 'nested', 'report.txt');
    const secondSaved = join(tempRoot, ownerId, 'docs', 'nested', 'report (1).txt');
    await expect(fs.readFile(firstSaved, 'utf8')).resolves.toBe('hello');
    await expect(fs.readFile(secondSaved, 'utf8')).resolves.toBe('goodbye');
  });

  it('rejects invalid upload requests and destination errors', async () => {
    await expect(service.uploadFiles(ownerId, 'local', '', [])).rejects.toThrow('files are required');
    await expect(
      service.uploadFiles(ownerId, 'local', 'missing', [
        {
          originalname: 'report.txt',
          buffer: Buffer.from('hello')
        } as Express.Multer.File
      ])
    ).rejects.toThrow('Destination folder not found');

    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    await expect(
      service.uploadFiles(ownerId, 'local', 'docs/report.txt', [
        {
          originalname: 'other.txt',
          buffer: Buffer.from('other')
        } as Express.Multer.File
      ])
    ).rejects.toThrow('Destination path must be a folder');

    await expect(
      service.uploadFiles(ownerId, 'local', 'docs', [
        {
          originalname: '../escape.txt',
          buffer: Buffer.from('bad')
        } as Express.Multer.File
      ])
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.uploadFiles(ownerId, 'local', 'docs', [
        {
          originalname: 'empty.txt'
        } as Express.Multer.File
      ])
    ).resolves.toEqual([]);
  });

  it('creates metadata targets from existing folders and files', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        size: 5,
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    fileModel.findOne
      .mockReturnValueOnce(
        query({
          _id: existingFolderId,
          name: 'docs'
        })
      )
      .mockReturnValueOnce(query(null));

    const folderTarget = await service.ensureTarget(ownerId, 'local', 'docs', 'folder');
    expect(folderTarget).toEqual({
      targetType: 'folder',
      targetId: existingFolderId,
      targetName: 'docs'
    });

    const fileTarget = await service.ensureTarget(ownerId, 'local', 'docs/report.txt', 'file');
    expect(fileTarget).toEqual({
      targetType: 'file',
      targetId: createdFileId,
      targetName: 'report.txt'
    });
    expect(fileModel).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'report.txt',
        isFolder: false,
        mimeType: 'text/plain',
        size: 5
      })
    );
  });

  it('validates target type mismatches and can create folder metadata', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        size: 5,
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    fileModel.findOne.mockReturnValue(query(null));

    await expect(service.ensureTarget(ownerId, 'local', 'docs', 'file')).rejects.toThrow('Not a file');
    await expect(service.ensureTarget(ownerId, 'local', 'docs/report.txt', 'folder')).rejects.toThrow('Not a folder');

    const createdFolder = await service.ensureTarget(ownerId, 'local', 'docs', 'folder');
    expect(createdFolder).toEqual({
      targetType: 'folder',
      targetId: createdFileId,
      targetName: 'docs'
    });
  });

  it('lists entries with drive and photo identifiers', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        size: 5,
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    const reportFileId = '507f1f77bcf86cd799439120';
    fileModel.find.mockReturnValueOnce(
      query([
        {
          _id: { toString: () => reportFileId },
          storageKey: `${ownerId}/docs/report.txt`,
          isFolder: false
        }
      ])
    );
    photoModel.find.mockReturnValueOnce(
      query([
        {
          _id: { toString: () => '507f1f77bcf86cd799439121' },
          fileId: { toString: () => reportFileId }
        }
      ])
    );

    const items = await service.listEntries(ownerId, 'local', 'docs');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      name: 'report.txt',
      driveFileId: reportFileId,
      photoId: '507f1f77bcf86cd799439121'
    });
  });

  it('keeps non-default volume filters as plain volume ids', async () => {
    const previousStorageVolumes = process.env.STORAGE_VOLUMES;
    process.env.STORAGE_VOLUMES = JSON.stringify([
      {
        id: 'local',
        label: 'Local',
        mountPath: join(tempRoot, 'primary'),
        isDefault: true,
        storageType: 'local'
      },
      {
        id: 'mirror',
        label: 'Mirror',
        mountPath: join(tempRoot, 'mirror'),
        isDefault: false,
        storageType: 'local'
      }
    ]);
    resetStorageVolumesCache();

    service = new StorageService(fileModel, photoModel as any);
    await service.createFolder(ownerId, 'mirror', '', 'docs');
    await service.uploadFiles(ownerId, 'mirror', 'docs', [
      {
        originalname: 'report.txt',
        size: 5,
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    fileModel.find.mockReturnValueOnce(query([]));
    photoModel.find.mockReturnValueOnce(query([]));

    await service.listEntries(ownerId, 'mirror', 'docs');
    expect(fileModel.find).toHaveBeenLastCalledWith(
      expect.objectContaining({
        volumeId: 'mirror'
      })
    );

    fileModel.findOne.mockReturnValueOnce(query(null));
    await service.ensureTarget(ownerId, 'mirror', 'docs/report.txt', 'file');
    expect(fileModel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        volumeId: 'mirror'
      })
    );

    process.env.STORAGE_VOLUMES = previousStorageVolumes;
    resetStorageVolumesCache();
    service = new StorageService(fileModel, photoModel as any);
  });

  it('keeps listing stable when file stats disappear and sorts folders before files', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.createFolder(ownerId, 'local', 'docs', 'z-folder');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'b.txt',
        size: 1,
        buffer: Buffer.from('b')
      } as Express.Multer.File,
      {
        originalname: 'a.txt',
        size: 1,
        buffer: Buffer.from('a')
      } as Express.Multer.File
    ]);

    const statSpy = jest.spyOn(fs, 'stat').mockRejectedValueOnce(new Error('race'));

    const items = await service.listEntries(ownerId, 'local', 'docs');
    expect(items.map((item) => item.name)).toEqual(['z-folder', 'a.txt', 'b.txt']);
    expect(items.find((item) => item.name === 'a.txt')?.size).toBeUndefined();

    statSpy.mockRestore();
  });

  it('rejects invalid open and move requests', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    await expect(service.openFile(ownerId, 'local', '')).rejects.toThrow('path is required');
    await expect(service.openFile(ownerId, 'local', 'docs')).rejects.toThrow('Not a file');
    await expect(service.moveItem(ownerId, 'local', 'docs', 'docs/archive')).rejects.toThrow(
      'Cannot move a folder inside itself'
    );
  });

  it('covers delete, move conflict and mime helper branches', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);
    await service.uploadFiles(ownerId, 'local', '', [
      {
        originalname: 'movie.mov',
        buffer: Buffer.from('video')
      } as Express.Multer.File
    ]);

    await expect(service.deleteItem(ownerId, 'local', '')).rejects.toThrow('path is required');
    await expect(service.deleteItem(ownerId, 'local', 'missing.txt')).rejects.toThrow('Path not found');

    await expect(service.moveItem(ownerId, 'local', 'missing.txt', 'other.txt')).rejects.toThrow('Source path not found');
    await expect(service.moveItem(ownerId, 'local', 'movie.mov', 'docs/report.txt')).rejects.toThrow(
      'Destination already exists'
    );

    const opened = await service.openFile(ownerId, 'local', 'movie.mov');
    expect(opened.mimeType).toBe('video/quicktime');

    expect((service as any).guessMimeType('archive.bin')).toBe('application/octet-stream');
    expect((service as any).sanitizeEntryName(' report?.txt ')).toBe('report_.txt');
    expect(() => (service as any).sanitizeEntryName('..')).toThrow(BadRequestException);
  });

  it('covers root listing bootstrap, unknown volume, and empty metadata branches', async () => {
    const rootItems = await service.listEntries(ownerId, 'local', '');
    expect(rootItems).toEqual([]);

    await expect(service.listEntries(ownerId, 'unknown', '')).rejects.toThrow('Unknown volume');
    await expect(service.listEntries('   ', 'local', '')).rejects.toThrow('Invalid user id');
  });

  it('handles delete and move with symlinks, same paths and mirror cleanup fallbacks', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    const symlinkPath = join(tempRoot, ownerId, 'docs', 'linked.txt');
    await fs.symlink(join(tempRoot, ownerId, 'docs', 'report.txt'), symlinkPath);

    await expect(service.deleteItem(ownerId, 'local', 'docs/linked.txt')).rejects.toThrow('Symbolic links are not allowed');
    await expect(service.moveItem(ownerId, 'local', 'docs/linked.txt', 'docs/other.txt')).rejects.toThrow(
      'Symbolic links are not allowed'
    );

    await expect(service.moveItem(ownerId, 'local', 'docs/report.txt', 'docs/report.txt')).resolves.toEqual({
      ok: true,
      path: 'docs/report.txt'
    });
    await expect(service.deleteItem(ownerId, 'local', 'docs/report.txt')).resolves.toEqual({
      ok: true,
      path: 'docs/report.txt'
    });
    await expect(fs.access(join(tempRoot, ownerId, 'docs', 'report.txt'))).rejects.toBeDefined();

    await expect((service as any).removePathIfExists(ownerId, 'local', 'docs/missing.txt')).resolves.toBeUndefined();
  });

  it('covers private remove helpers for files, folders and symlinks', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);
    await service.createFolder(ownerId, 'local', 'docs', 'folder');

    await expect((service as any).removePathIfExists(ownerId, 'local', 'docs/report.txt')).resolves.toBeUndefined();
    await expect(fs.access(join(tempRoot, ownerId, 'docs', 'report.txt'))).rejects.toBeDefined();

    await expect((service as any).removePathIfExists(ownerId, 'local', 'docs/folder')).resolves.toBeUndefined();
    await expect(fs.access(join(tempRoot, ownerId, 'docs', 'folder'))).rejects.toBeDefined();

    const symlinkPath = join(tempRoot, ownerId, 'docs', 'linked-remove.txt');
    await fs.symlink(join(tempRoot, ownerId, 'missing-target.txt'), symlinkPath);
    await expect((service as any).removePathIfExists(ownerId, 'local', 'docs/linked-remove.txt')).rejects.toThrow(
      'Symbolic links are not allowed'
    );
  });

  it('covers helper fallbacks for uploads, cross-volume copy and deletion', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    const filePath = join(tempRoot, ownerId, 'docs', 'report.txt');
    const copyTarget = join(tempRoot, ownerId, 'docs', 'copied.txt');
    await expect((service as any).copyPathAcrossVolumes(ownerId, 'local', 'docs/report.txt', 'local', 'docs/copied.txt')).resolves.toBeUndefined();
    await expect(fs.readFile(copyTarget, 'utf8')).resolves.toBe('hello');

    const dirTarget = join(tempRoot, ownerId, 'docs-copy');
    await expect((service as any).copyPathAcrossVolumes(ownerId, 'local', 'docs', 'local', 'docs-copy')).resolves.toBeUndefined();
    await expect(fs.access(dirTarget)).resolves.toBeUndefined();

    const symlinkTarget = join(tempRoot, ownerId, 'docs', 'linked-copy.txt');
    await fs.symlink(filePath, symlinkTarget);
    await expect((service as any).copyPathAcrossVolumes(ownerId, 'local', 'docs/linked-copy.txt', 'local', 'docs/copied-link.txt')).rejects.toThrow(
      'Symbolic links are not allowed'
    );

    jest.spyOn(fs, 'lstat').mockResolvedValueOnce({
      isSymbolicLink: () => false,
      isDirectory: () => false,
      isFile: () => false
    } as any);
    await expect((service as any).copyPathAcrossVolumes(ownerId, 'local', 'docs/report.txt', 'local', 'docs/invalid')).rejects.toThrow(
      'Unsupported path type'
    );
    jest.restoreAllMocks();

    const tempUpload = join(tempRoot, 'temp-upload.txt');
    await fs.writeFile(tempUpload, 'from-path', 'utf8');
    await expect((service as any).persistUploadedFile({ path: tempUpload } as Express.Multer.File, join(tempRoot, ownerId, 'from-path.txt'))).resolves.toBe(9);

    const tempUploadCrossDevice = join(tempRoot, 'temp-upload-cross-device.txt');
    const crossDeviceTarget = join(tempRoot, ownerId, 'from-cross-device.txt');
    await fs.writeFile(tempUploadCrossDevice, 'copy-me', 'utf8');
    const renameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('cross-device'), { code: 'EXDEV' }));
    await expect((service as any).persistUploadedFile({ path: tempUploadCrossDevice } as Express.Multer.File, crossDeviceTarget)).resolves.toBe(7);
    await expect(fs.readFile(crossDeviceTarget, 'utf8')).resolves.toBe('copy-me');
    await expect(fs.access(tempUploadCrossDevice)).rejects.toBeDefined();
    renameSpy.mockRestore();

    await expect((service as any).persistUploadedFile({} as Express.Multer.File, join(tempRoot, ownerId, 'missing.txt'))).rejects.toThrow(
      'Missing uploaded file payload'
    );
  });

  it('covers mime/path/name helpers and allocation exhaustion', async () => {
    expect((service as any).normalizeRelativePath(null)).toBe('');
    expect(() => (service as any).sanitizeOwnerId(null)).toThrow('Invalid user id');
    expect((service as any).toOwnerStorageKey(' user:1 ', '')).toBe('user_1');
    expect((service as any).guessMimeType('image.heic')).toBe('image/heif');
    expect((service as any).guessMimeType('image.jpg')).toBe('image/jpeg');
    expect((service as any).guessMimeType('image.png')).toBe('image/png');
    expect((service as any).guessMimeType('image.gif')).toBe('image/gif');
    expect((service as any).guessMimeType('image.bmp')).toBe('image/bmp');
    expect((service as any).guessMimeType('image.tiff')).toBe('image/tiff');
    expect((service as any).guessMimeType('image.avif')).toBe('image/avif');
    expect((service as any).guessMimeType('document.pdf')).toBe('application/pdf');
    expect((service as any).guessMimeType('notes.md')).toBe('text/markdown');
    expect((service as any).guessMimeType('table.csv')).toBe('text/csv');
    expect((service as any).guessMimeType('data.json')).toBe('application/json');
    expect((service as any).guessMimeType('movie.mp4')).toBe('video/mp4');
    expect((service as any).guessMimeType('track.mp3')).toBe('audio/mpeg');
    expect((service as any).normalizeIncomingUploadPath('')).toBe('file');
    expect((service as any).normalizeIncomingUploadPath(undefined)).toBe('file');
    expect((service as any).normalizeIncomingUploadPath('nested\\report.txt')).toBe('nested/report.txt');
    expect(() => (service as any).normalizeIncomingUploadPath('../escape.txt')).toThrow('Invalid upload path');
    expect((service as any).normalizeRelativePath('nested\\path')).toBe('nested/path');
    expect(() => (service as any).normalizeRelativePath('/etc')).toThrow('Invalid path');
    expect(() => (service as any).normalizeRelativePath('nested/../escape')).toThrow('Invalid path');
    expect(() => (service as any).sanitizeOwnerId('   ')).toThrow('Invalid user id');
    expect(() => (service as any).sanitizeEntryName('')).toThrow('Invalid name');
    await expect((service as any).resolveUniqueTargetPath(tempRoot, 'report')).resolves.toBe(join(tempRoot, 'report'));

    jest.spyOn(fs, 'access').mockResolvedValue(undefined as any);
    await expect((service as any).resolveUniqueTargetPath(tempRoot, 'report.txt')).rejects.toThrow('Unable to allocate filename');
    jest.restoreAllMocks();
  });

  it('propagates non-EXDEV rename errors during storage moves and uploads', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    const moveRenameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
    await expect(service.moveItem(ownerId, 'local', 'docs/report.txt', 'docs/renamed.txt')).rejects.toThrow('denied');
    moveRenameSpy.mockRestore();

    const tempUpload = join(tempRoot, 'temp-upload-denied.txt');
    await fs.writeFile(tempUpload, 'payload', 'utf8');
    const uploadRenameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
    await expect(
      (service as any).persistUploadedFile({ path: tempUpload } as Express.Multer.File, join(tempRoot, ownerId, 'denied.txt'))
    ).rejects.toThrow('denied');
    uploadRenameSpy.mockRestore();
  });

  it('covers defensive safe path checks and missing move endpoints', async () => {
    jest.spyOn(service as any, 'normalizeRelativePath').mockReturnValue('../../outside');
    expect(() => (service as any).resolveSafePath(ownerId, 'local', 'ignored')).toThrow('Invalid path');
    jest.restoreAllMocks();

    await expect(service.moveItem(ownerId, 'local', '', 'target')).rejects.toThrow('from and to are required');
    await expect(service.moveItem(ownerId, 'local', 'source', '')).rejects.toThrow('from and to are required');
  });

  it('covers ensureTarget and openFile not-found/error branches', async () => {
    await expect(service.ensureTarget(ownerId, 'local', '', 'file')).rejects.toThrow('path is required');
    await expect(service.ensureTarget(ownerId, 'local', 'missing.txt', 'file')).rejects.toThrow('Path not found');
    await expect(service.openFile(ownerId, 'local', 'missing.txt')).rejects.toThrow('File not found');

    const statSpy = jest.spyOn(fs, 'stat').mockRejectedValueOnce(Object.assign(new Error('boom'), { code: 'EACCES' }));
    await expect(service.openFile(ownerId, 'local', 'blocked.txt')).rejects.toThrow('boom');
    statSpy.mockRestore();
  });

  it('covers createFolderAtPath validation and existing file conflicts', async () => {
    await expect(service.createFolderAtPath(ownerId, 'local', '')).rejects.toThrow('path is required');

    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    await expect(service.createFolderAtPath(ownerId, 'local', 'docs/report.txt')).rejects.toThrow(
      'A file already exists at this path'
    );
  });

  it('propagates unexpected lstat errors when removing mirror paths', async () => {
    const lstatSpy = jest.spyOn(fs, 'lstat').mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));

    await expect((service as any).removePathIfExists(ownerId, 'local', 'docs/blocked.txt')).rejects.toThrow('denied');

    lstatSpy.mockRestore();
  });

  it('covers moveItem EXDEV fallback by copying then deleting the source', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    const renameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('cross-device'), { code: 'EXDEV' }));

    await expect(service.moveItem(ownerId, 'local', 'docs/report.txt', 'docs/moved.txt')).resolves.toEqual({
      ok: true,
      path: 'docs/moved.txt'
    });

    await expect(fs.readFile(join(tempRoot, ownerId, 'docs', 'moved.txt'), 'utf8')).resolves.toBe('hello');
    await expect(fs.access(join(tempRoot, ownerId, 'docs', 'report.txt'))).rejects.toBeDefined();

    renameSpy.mockRestore();
  });

  it('covers moveItem EXDEV fallback for directories', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    const renameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('cross-device'), { code: 'EXDEV' }));

    await expect(service.moveItem(ownerId, 'local', 'docs', 'docs-moved')).resolves.toEqual({
      ok: true,
      path: 'docs-moved'
    });

    await expect(fs.readFile(join(tempRoot, ownerId, 'docs-moved', 'report.txt'), 'utf8')).resolves.toBe('hello');
    await expect(fs.access(join(tempRoot, ownerId, 'docs'))).rejects.toBeDefined();

    renameSpy.mockRestore();
  });

  it('ignores cleanup failures during cross-volume copy and upload EXDEV fallback', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');
    await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        originalname: 'report.txt',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);

    const rmSpy = jest.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('ignored cleanup'));
    await expect((service as any).copyPathAcrossVolumes(ownerId, 'local', 'docs/report.txt', 'local', 'docs/copied-cleanup.txt')).resolves.toBeUndefined();
    await expect(fs.readFile(join(tempRoot, ownerId, 'docs', 'copied-cleanup.txt'), 'utf8')).resolves.toBe('hello');
    rmSpy.mockRestore();

    const tempUploadCrossDevice = join(tempRoot, 'temp-upload-unlink-fails.txt');
    const crossDeviceTarget = join(tempRoot, ownerId, 'from-cross-device-unlink-fails.txt');
    await fs.writeFile(tempUploadCrossDevice, 'copy-me', 'utf8');
    const renameSpy = jest.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('cross-device'), { code: 'EXDEV' }));
    const unlinkSpy = jest.spyOn(fs, 'unlink').mockRejectedValueOnce(new Error('ignored unlink'));

    await expect((service as any).persistUploadedFile({ path: tempUploadCrossDevice } as Express.Multer.File, crossDeviceTarget)).resolves.toBe(7);
    await expect(fs.readFile(crossDeviceTarget, 'utf8')).resolves.toBe('copy-me');

    renameSpy.mockRestore();
    unlinkSpy.mockRestore();
  });

  it('covers remaining storage listing and upload helper branches directly', async () => {
    await service.createFolder(ownerId, 'local', '', 'docs');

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

    const items = await service.listEntries(ownerId, 'local', 'docs');
    expect(items.map((item) => item.name)).toEqual(['archive', 'report.txt']);
    readdirSpy.mockRestore();
    statSpy.mockRestore();

    const uploaded = await service.uploadFiles(ownerId, 'local', 'docs', [
      {
        fieldname: '',
        buffer: Buffer.from('hello')
      } as Express.Multer.File
    ]);
    expect(uploaded).toEqual([
      expect.objectContaining({
        name: 'file',
        path: 'docs/file'
      })
    ]);
  });
});
