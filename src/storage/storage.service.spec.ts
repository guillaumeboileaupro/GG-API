import { NotFoundException } from '@nestjs/common';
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
