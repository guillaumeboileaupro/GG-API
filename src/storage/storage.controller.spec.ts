import { BadRequestException, ForbiddenException, StreamableFile } from '@nestjs/common';
import { Readable } from 'stream';
import { StorageController } from './storage.controller';

jest.mock('../common/upload-temp', () => ({
  cleanupUploadedTempFiles: jest.fn().mockResolvedValue(undefined)
}));

jest.mock('../common/storage-usage', () => ({
  getStorageUsage: jest.fn().mockResolvedValue({ totalGb: 100, availableGb: 40 })
}));

jest.mock('../common/storage-volumes', () => ({
  getStorageVolumes: jest.fn(() => [
    { id: 'disk1', label: 'Disk 1', isDefault: true, storageType: 'nas', mountPath: '/data/disk1' },
    { id: 'local', label: 'Local', isDefault: false, storageType: 'local', mountPath: '/data/local' }
  ]),
  getStorageVolumeById: jest.fn((id: string) => {
    const map: Record<string, any> = {
      disk1: { id: 'disk1', label: 'Disk 1', isDefault: true, storageType: 'nas', mountPath: '/data/disk1' },
      local: { id: 'local', label: 'Local', isDefault: false, storageType: 'local', mountPath: '/data/local' }
    };
    return map[id] ?? null;
  })
}));

jest.mock('fs', () => ({
  createReadStream: jest.fn(() => Readable.from(['hello'])),
  promises: {
    access: jest.fn().mockResolvedValue(undefined)
  }
}));

describe('StorageController', () => {
  let controller: StorageController;
  let storageService: Record<string, jest.Mock>;
  let aclRules: { canAccess: jest.Mock };
  const user = { userId: 'u1', role: 'user' };

  beforeEach(() => {
    storageService = {
      listEntries: jest.fn(),
      openFile: jest.fn(),
      createFolder: jest.fn(),
      createFolderAtPath: jest.fn(),
      uploadFiles: jest.fn(),
      deleteItem: jest.fn(),
      moveItem: jest.fn(),
      ensureTarget: jest.fn()
    };
    aclRules = {
      canAccess: jest.fn().mockResolvedValue(true)
    };
    controller = new StorageController(storageService as any, aclRules as any);
  });

  it('lists only volumes the user can access', async () => {
    aclRules.canAccess
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const result = await controller.listVolumes(user);

    expect(result.items).toEqual([
      { id: 'disk1', label: 'Disk 1', isDefault: true, storageType: 'nas' }
    ]);
  });

  it('lists disks with usage details', async () => {
    const result = await controller.listDisks(user);

    expect(result).toEqual([
      { diskId: 'disk1', label: 'Disk 1', type: 'nas', capacity: 100, free: 40 },
      { diskId: 'local', label: 'Local', type: 'local', capacity: 100, free: 40 }
    ]);
  });

  it('skips disks without read access', async () => {
    aclRules.canAccess
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const result = await controller.listDisks(user);

    expect(result).toEqual([
      { diskId: 'local', label: 'Local', type: 'local', capacity: 100, free: 40 }
    ]);
  });

  it('rejects missing disk identifiers', async () => {
    await expect(controller.listTree(user, {} as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unauthorized access', async () => {
    aclRules.canAccess.mockResolvedValue(false);

    await expect(controller.listTree(user, { diskId: 'disk1' } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects unknown volumes before checking ACLs', async () => {
    await expect(controller.listTree(user, { diskId: 'missing' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates folders via parentPath or path', async () => {
    storageService.createFolder.mockResolvedValue({ ok: true, path: 'docs' });
    storageService.createFolderAtPath.mockResolvedValue({ ok: true, path: 'docs/nested' });

    await expect(controller.createFolder(user, { diskId: 'disk1', parentPath: '', name: 'docs' } as any)).resolves.toEqual({
      ok: true,
      path: 'docs'
    });
    await expect(controller.createFolder(user, { diskId: 'disk1', path: 'docs/nested' } as any)).resolves.toEqual({
      ok: true,
      path: 'docs/nested'
    });
    await expect(controller.createFolder(user, { diskId: 'disk1' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('uploads files and validates non-empty uploads', async () => {
    storageService.uploadFiles.mockResolvedValue([{ path: 'docs/file.txt' }]);

    await expect(controller.upload(user, [] as any, { diskId: 'disk1' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.upload(user, [{ originalname: 'file.txt' }] as any, { diskId: 'disk1', path: 'docs' } as any)
    ).resolves.toEqual({ ok: true, uploaded: [{ path: 'docs/file.txt' }] });
  });

  it('uploads to the volume root when the target path is omitted', async () => {
    storageService.uploadFiles.mockResolvedValue([{ path: 'file.txt' }]);

    await expect(
      controller.upload(user, [{ originalname: 'file.txt' }] as any, { diskId: 'disk1' } as any)
    ).resolves.toEqual({ ok: true, uploaded: [{ path: 'file.txt' }] });
    expect(storageService.uploadFiles).toHaveBeenLastCalledWith('u1', 'disk1', '', [{ originalname: 'file.txt' }]);
  });

  it('validates delete, move and ensure-target inputs', async () => {
    storageService.deleteItem.mockResolvedValue({ ok: true });
    storageService.moveItem.mockResolvedValue({ ok: true });
    storageService.ensureTarget.mockResolvedValue({ ok: true });

    await expect(controller.deleteItem(user, { diskId: 'disk1' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.moveItem(user, { diskId: 'disk1', from: '', to: '' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.ensureTarget(user, { diskId: 'disk1', path: '', type: 'file' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.ensureTarget(user, { diskId: 'disk1', path: 'docs', type: 'weird' } as any)).rejects.toBeInstanceOf(BadRequestException);

    await expect(controller.deleteItem(user, { diskId: 'disk1', path: 'docs' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.putMoveItem(user, { diskId: 'disk1', from: 'a', to: 'b' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.renameItem(user, { diskId: 'disk1', from: 'a', to: 'b' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.ensureTarget(user, { diskId: 'disk1', path: 'docs', type: 'folder' } as any)).resolves.toEqual({ ok: true });
  });

  it('streams files inline or as attachments', async () => {
    storageService.openFile.mockResolvedValue({
      fullPath: '/tmp/demo.txt',
      filename: 'demo "file".txt',
      mimeType: 'text/plain'
    });
    const res = { setHeader: jest.fn() } as any;

    const inline = await controller.openFile(user, 'disk1', '', 'docs/demo.txt', undefined, res);
    const attachment = await controller.download(user, 'disk1', '', 'docs/demo.txt', res);

    expect(inline).toBeInstanceOf(StreamableFile);
    expect(attachment).toBeInstanceOf(StreamableFile);
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('inline; filename="demo _file_.txt"')
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('attachment; filename="demo _file_.txt"')
    );
  });

  it('returns a normalized empty tree path and validates missing download paths', async () => {
    storageService.listEntries.mockResolvedValue([{ name: 'docs' }]);

    await expect(controller.listTree(user, { diskId: 'disk1' } as any)).resolves.toEqual({
      diskId: 'disk1',
      path: '',
      items: [{ name: 'docs' }]
    });
    await expect(controller.openFile(user, 'disk1', '', '', undefined, { setHeader: jest.fn() } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('passes null target ids to ACLs for local volumes and normalizes attachment filenames', async () => {
    storageService.openFile.mockResolvedValue({
      fullPath: '/tmp/demo.txt',
      filename: ' \u0000 ',
      mimeType: 'text/plain'
    });
    const res = { setHeader: jest.fn() } as any;

    await controller.download(user, 'local', '', 'docs/demo.txt', res);

    expect(aclRules.canAccess).toHaveBeenCalledWith(
      { userId: 'u1', role: 'user' },
      'local',
      null,
      'read'
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('filename="_"')
    );
  });

  it('falls back to download names when the streamed filename is empty', async () => {
    storageService.openFile.mockResolvedValue({
      fullPath: '/tmp/demo.txt',
      filename: '',
      mimeType: 'text/plain'
    });
    const res = { setHeader: jest.fn() } as any;

    await controller.download(user, 'disk1', '', 'docs/demo.txt', res);

    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('filename="download"')
    );
  });
});
