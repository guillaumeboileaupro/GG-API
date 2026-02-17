import { BadRequestException } from '@nestjs/common';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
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
});
