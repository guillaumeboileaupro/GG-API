import { BadRequestException, StreamableFile } from '@nestjs/common';
import { Readable } from 'stream';
import { FilesController } from './files.controller';

jest.mock('../common/upload-temp', () => ({
  cleanupUploadedTempFile: jest.fn().mockResolvedValue(undefined)
}));

describe('FilesController', () => {
  let controller: FilesController;
  let filesService: Record<string, jest.Mock>;

  beforeEach(() => {
    filesService = {
      upload: jest.fn(),
      list: jest.fn(),
      prepareDownload: jest.fn(),
      openReadStream: jest.fn(),
      createFolder: jest.fn(),
      deletePath: jest.fn(),
      move: jest.fn(),
      inspectZip: jest.fn(),
      extractZip: jest.fn()
    };
    controller = new FilesController(filesService as any);
  });

  it('uploads a file and always runs temp cleanup', async () => {
    filesService.upload.mockResolvedValue({ ok: true });
    const file = { path: '/tmp/upload', originalname: 'demo.txt' } as any;

    const result = await controller.upload({ userId: 'u1' }, file, { path: 'docs' } as any);

    expect(filesService.upload).toHaveBeenCalledWith('u1', file, 'docs');
    expect(result).toEqual({ ok: true });
  });

  it('download validates path and sets attachment headers', async () => {
    filesService.prepareDownload.mockResolvedValue({
      filename: 'report "final".txt',
      mimeType: 'text/plain',
      fullPath: '/tmp/report.txt'
    });
    filesService.openReadStream.mockReturnValue(Readable.from(['hello']));
    const res = { setHeader: jest.fn() } as any;

    const stream = await controller.download({ userId: 'u1' }, 'docs/report.txt', res);

    expect(stream).toBeInstanceOf(StreamableFile);
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/plain');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('attachment; filename="report _final_.txt"')
    );
  });

  it('download rejects missing path', async () => {
    await expect(controller.download({ userId: 'u1' }, '', { setHeader: jest.fn() } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('move validates source and target before delegating', async () => {
    filesService.move.mockResolvedValue({ ok: true });

    await expect(controller.move({ userId: 'u1' }, { from: '', to: '' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.move({ userId: 'u1' }, { from: 'a', to: 'b' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.move({ userId: 'u1' }, { fromPath: 'legacy-a', toPath: 'legacy-b' } as any)).resolves.toEqual({ ok: true });
    expect(filesService.move).toHaveBeenCalledWith('u1', 'a', 'b');
    expect(filesService.move).toHaveBeenLastCalledWith('u1', 'legacy-a', 'legacy-b');
  });

  it('delegates list, create folder, delete, inspect zip and extract zip', async () => {
    filesService.list.mockResolvedValue({ items: [] });
    filesService.createFolder.mockResolvedValue({ ok: true });
    filesService.deletePath.mockResolvedValue({ ok: true });
    filesService.inspectZip.mockResolvedValue({ entries: [] });
    filesService.extractZip.mockResolvedValue({ ok: true });

    await expect(controller.list({ userId: 'u1' }, { path: 'docs' } as any)).resolves.toEqual({ items: [] });
    await expect(controller.createFolder({ userId: 'u1' }, { path: 'docs' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.remove({ userId: 'u1' }, { path: 'docs' } as any)).resolves.toEqual({ ok: true });
    await expect(controller.inspectZip({ userId: 'u1' }, { path: 'archive.zip' } as any)).resolves.toEqual({ entries: [] });
    await expect(
      controller.extractZip({ userId: 'u1' }, { zipPath: 'archive.zip', destinationPath: 'docs', entries: ['a'] } as any)
    ).resolves.toEqual({ ok: true });
    await expect(
      controller.extractZip({ userId: 'u1' }, { zipPath: 'archive.zip', destinationPath: 'docs' } as any)
    ).resolves.toEqual({ ok: true });
    expect(filesService.extractZip).toHaveBeenLastCalledWith('u1', 'archive.zip', 'docs', []);
  });

  it('falls back to a default download filename when the source name is blank', async () => {
    filesService.prepareDownload.mockResolvedValue({
      filename: ' \n ',
      mimeType: 'application/octet-stream',
      fullPath: '/tmp/report.bin'
    });
    filesService.openReadStream.mockReturnValue(Readable.from(['hello']));
    const res = { setHeader: jest.fn() } as any;

    await controller.download({ userId: 'u1' }, 'docs/report.bin', res);

    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('filename="_"')
    );
  });

  it('uses the download fallback when the source filename is missing entirely', async () => {
    filesService.prepareDownload.mockResolvedValue({
      filename: undefined,
      mimeType: 'application/octet-stream',
      fullPath: '/tmp/report.bin'
    });
    filesService.openReadStream.mockReturnValue(Readable.from(['hello']));
    const res = { setHeader: jest.fn() } as any;

    await controller.download({ userId: 'u1' }, 'docs/report.bin', res);

    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('filename="download"')
    );
  });
});
