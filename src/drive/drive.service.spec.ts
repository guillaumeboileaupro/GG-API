import { BadRequestException, NotFoundException } from '@nestjs/common';
import { promises as fs } from 'fs';
import { Types } from 'mongoose';
import { resolveStorageDir, resolveStoragePath } from '../common/storage-path';
import { resetStorageVolumesCache } from '../common/storage-volumes';
import { DriveService } from './drive.service';

type AnyObj = Record<string, any>;

const execResult = <T>(value: T) => ({
  exec: jest.fn().mockResolvedValue(value)
});

const makeFile = (overrides: AnyObj = {}) => {
  const file: AnyObj = {
    _id: new Types.ObjectId(overrides.id ?? '507f1f77bcf86cd799439012'),
    ownerId: new Types.ObjectId(overrides.ownerId ?? '507f1f77bcf86cd799439011'),
    folderId: overrides.folderId ? new Types.ObjectId(overrides.folderId) : undefined,
    isFolder: overrides.isFolder ?? false,
    name: overrides.name ?? 'report.pdf',
    mimeType: overrides.mimeType ?? 'application/pdf',
    size: overrides.size ?? 42,
    storageKey: overrides.storageKey ?? 'files/report.pdf',
    volumeId: overrides.volumeId ?? 'local',
    deletedAt: overrides.deletedAt ?? null,
    createdAt: overrides.createdAt ?? new Date('2026-07-09T11:00:00.000Z'),
    updatedAt: overrides.updatedAt ?? new Date('2026-07-09T11:00:00.000Z')
  };
  file.save = jest.fn().mockResolvedValue(file);
  return file;
};

describe('DriveService', () => {
  let service: DriveService;
  let fileModel: AnyObj;
  let photosService: AnyObj;

  const originalStorageVolumes = process.env.STORAGE_VOLUMES;
  const originalRedundancyEnabled = process.env.STORAGE_REDUNDANCY_ENABLED;
  const originalRedundancyVolumes = process.env.STORAGE_REDUNDANCY_VOLUMES;
  const originalStorageBasePath = process.env.STORAGE_BASE_PATH;

  beforeEach(() => {
    process.env.STORAGE_BASE_PATH = '/tmp/personal-cloud-local';
    process.env.STORAGE_VOLUMES = JSON.stringify([
      { id: 'local', label: 'Local', mountPath: '/tmp/personal-cloud-local', isDefault: true, storageType: 'local' },
      { id: 'archive', label: 'Archive', mountPath: '/tmp/personal-cloud-archive', storageType: 'nas' },
      { id: 'mirror', label: 'Mirror', mountPath: '/tmp/personal-cloud-mirror', storageType: 'nas' }
    ]);
    process.env.STORAGE_REDUNDANCY_ENABLED = 'false';
    process.env.STORAGE_REDUNDANCY_VOLUMES = '';
    resetStorageVolumesCache();

    fileModel = {
      findOne: jest.fn(),
      find: jest.fn()
    };
    photosService = {
      syncFromDriveFileUpdate: jest.fn().mockResolvedValue(undefined)
    };

    service = new DriveService(fileModel as any, photosService as any);
  });

  afterEach(() => {
    process.env.STORAGE_VOLUMES = originalStorageVolumes;
    process.env.STORAGE_REDUNDANCY_ENABLED = originalRedundancyEnabled;
    process.env.STORAGE_REDUNDANCY_VOLUMES = originalRedundancyVolumes;
    process.env.STORAGE_BASE_PATH = originalStorageBasePath;
    resetStorageVolumesCache();
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('rejects invalid folder and parent identifiers before querying Mongo', async () => {
    await expect(service.listFiles('507f1f77bcf86cd799439011', { folderId: '../escape' })).rejects.toThrow(
      new BadRequestException('Invalid folderId')
    );
    await expect(service.listFolders('507f1f77bcf86cd799439011', { parentId: '/absolute' })).rejects.toThrow(
      new BadRequestException('Invalid parentId')
    );

    expect(fileModel.find).not.toHaveBeenCalled();
  });

  it('rejects file updates when the file or target folder is not owned by the caller', async () => {
    fileModel.findOne
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(makeFile()))
      .mockReturnValueOnce(execResult(null));

    await expect(
      service.updateFile('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012', { name: 'renamed.pdf' })
    ).rejects.toThrow(new NotFoundException('File not found'));

    await expect(
      service.updateFile('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012', {
        folderId: '507f1f77bcf86cd799439099'
      })
    ).rejects.toThrow(new NotFoundException('Folder not found'));

    expect(photosService.syncFromDriveFileUpdate).not.toHaveBeenCalled();
  });

  it('short-circuits volume moves when the target volume is unchanged', async () => {
    const file = makeFile();
    const mkdirSpy = jest.spyOn(fs, 'mkdir').mockResolvedValue(undefined);
    const renameSpy = jest.spyOn(fs, 'rename').mockResolvedValue(undefined);
    fileModel.findOne.mockReturnValueOnce(execResult(file));

    await expect(
      service.moveFileToVolume('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012', 'local')
    ).resolves.toMatchObject({
      id: '507f1f77bcf86cd799439012',
      volumeId: 'local',
      storageKey: 'files/report.pdf'
    });

    expect(file.save).not.toHaveBeenCalled();
    expect(mkdirSpy).not.toHaveBeenCalled();
    expect(renameSpy).not.toHaveBeenCalled();
    expect(photosService.syncFromDriveFileUpdate).not.toHaveBeenCalled();
  });

  it('rejects a volume move when the owned file has no storage key', async () => {
    fileModel.findOne.mockReturnValueOnce(execResult(makeFile({ storageKey: '' })));

    await expect(
      service.moveFileToVolume('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012', 'archive')
    ).rejects.toThrow(new BadRequestException('Missing storage key'));
  });

  it('moves an owned file to another volume and resynchronizes linked photos', async () => {
    const file = makeFile();
    const mkdirSpy = jest.spyOn(fs, 'mkdir').mockResolvedValue(undefined);
    const renameSpy = jest.spyOn(fs, 'rename').mockResolvedValue(undefined);
    fileModel.findOne.mockReturnValueOnce(execResult(file));

    await expect(
      service.moveFileToVolume('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012', 'archive')
    ).resolves.toMatchObject({
      id: '507f1f77bcf86cd799439012',
      volumeId: 'archive'
    });

    expect(mkdirSpy).toHaveBeenCalledWith(resolveStorageDir('files', 'archive'), { recursive: true });
    expect(renameSpy).toHaveBeenCalledWith(
      resolveStoragePath('files/report.pdf', 'local'),
      resolveStoragePath('files/report.pdf', 'archive')
    );
    expect(file.save).toHaveBeenCalled();
    expect(photosService.syncFromDriveFileUpdate).toHaveBeenCalledWith('507f1f77bcf86cd799439011', file);
  });

  it('rejects delete, restore and download when the owned resource is missing or incomplete', async () => {
    fileModel.findOne
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(makeFile({ storageKey: '' })));

    await expect(service.softDelete('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012')).rejects.toThrow(
      new NotFoundException('File not found')
    );
    await expect(service.restore('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012')).rejects.toThrow(
      new NotFoundException('File not found')
    );
    await expect(service.getDownload('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012')).rejects.toThrow(
      new BadRequestException('Missing storage key')
    );
  });

  it('falls back to a redundant volume when the primary copy is unavailable', async () => {
    process.env.STORAGE_REDUNDANCY_ENABLED = 'true';
    process.env.STORAGE_REDUNDANCY_VOLUMES = 'local,mirror';
    resetStorageVolumesCache();

    const primaryPath = resolveStoragePath('files/report.pdf', 'local');
    const mirrorPath = resolveStoragePath('files/report.pdf', 'mirror');
    jest.spyOn(fs, 'stat').mockImplementation(async (targetPath) => {
      if (targetPath === primaryPath) {
        throw new Error('missing');
      }
      if (targetPath === mirrorPath) {
        return { isFile: () => true } as any;
      }
      throw new Error('missing');
    });

    await expect(service.resolveReadableStoragePath('files/report.pdf', 'local')).resolves.toEqual({
      fullPath: mirrorPath,
      volumeId: 'mirror'
    });
  });

  it('throws when no readable copy exists on any configured volume', async () => {
    jest.spyOn(fs, 'stat').mockRejectedValue(new Error('missing'));

    await expect(service.resolveReadableStoragePath('files/ghost.pdf', 'archive')).rejects.toThrow(
      new NotFoundException('File not found on any redundant volume')
    );
  });

  it('filters invalid and duplicate ids before querying owned files', async () => {
    const ownedFile = makeFile();
    fileModel.find.mockReturnValueOnce(execResult([ownedFile]));

    await expect(
      service.findOwnedByIds('507f1f77bcf86cd799439011', [
        'invalid-id',
        '507f1f77bcf86cd799439012',
        '507f1f77bcf86cd799439012'
      ])
    ).resolves.toEqual([ownedFile]);

    expect(fileModel.find).toHaveBeenCalledWith({
      _id: {
        $in: [expect.any(Types.ObjectId)]
      },
      ownerId: expect.any(Types.ObjectId)
    });
  });

  it('uses the default-volume fallback filter when searching by storage key', async () => {
    const file = makeFile();
    fileModel.findOne.mockReturnValueOnce(execResult(file));

    await expect(
      service.findOwnedByStorageKey('507f1f77bcf86cd799439011', 'local', 'files/report.pdf')
    ).resolves.toBe(file);

    expect(fileModel.findOne).toHaveBeenCalledWith({
      ownerId: expect.any(Types.ObjectId),
      volumeId: { $in: ['local', null] },
      storageKey: 'files/report.pdf',
      isFolder: false
    });
  });
});
