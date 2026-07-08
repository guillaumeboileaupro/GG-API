import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { cleanupUploadedTempFile, cleanupUploadedTempFiles } from './upload-temp';

describe('upload temp cleanup', () => {
  it('removes a temp file path when present', async () => {
    const filePath = join(await fs.mkdtemp(join(tmpdir(), 'pc-upload-clean-')), 'upload.tmp');
    await fs.writeFile(filePath, 'data', 'utf8');

    await cleanupUploadedTempFile({ path: filePath } as Express.Multer.File);

    await expect(fs.access(filePath)).rejects.toBeDefined();
  });

  it('handles multiple files and missing paths safely', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'pc-upload-clean-list-'));
    const one = join(dir, 'one.tmp');
    const two = join(dir, 'two.tmp');
    await fs.writeFile(one, '1', 'utf8');
    await fs.writeFile(two, '2', 'utf8');

    await cleanupUploadedTempFiles([
      { path: one } as Express.Multer.File,
      { path: two } as Express.Multer.File,
      {} as Express.Multer.File
    ]);

    await expect(fs.access(one)).rejects.toBeDefined();
    await expect(fs.access(two)).rejects.toBeDefined();
  });

  it('ignores empty inputs and rm failures', async () => {
    const rmSpy = jest.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('busy'));

    await expect(cleanupUploadedTempFile({ path: '/tmp/missing-file' } as Express.Multer.File)).resolves.toBeUndefined();
    await expect(cleanupUploadedTempFile(undefined)).resolves.toBeUndefined();
    await expect(cleanupUploadedTempFiles(null)).resolves.toBeUndefined();

    expect(rmSpy).toHaveBeenCalledWith('/tmp/missing-file', { force: true });
  });
});
