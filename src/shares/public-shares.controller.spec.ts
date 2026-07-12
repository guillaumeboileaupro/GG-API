import { BadRequestException } from '@nestjs/common';
import { PublicSharesController } from './public-shares.controller';

type AnyObj = Record<string, any>;

describe('PublicSharesController', () => {
  let controller: PublicSharesController;
  let sharesService: AnyObj;

  beforeEach(() => {
    sharesService = {
      resolvePublicShare: jest.fn(),
      getSharedFileDownload: jest.fn(),
      getSharedImage: jest.fn(),
      getSharedAlbumImage: jest.fn(),
      getSharedAlbumThumbnailStream: jest.fn()
    };

    controller = new PublicSharesController(sharesService as any);
  });

  it('rejects shared downloads that resolve outside the configured storage mount', async () => {
    sharesService.getSharedFileDownload.mockResolvedValue({
      file: {
        storageKey: '../etc/passwd',
        volumeId: 'local',
        mimeType: 'application/octet-stream'
      },
      filename: 'passwd'
    });

    await expect(controller.download('token', {} as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects shared images that resolve outside the configured storage mount', async () => {
    sharesService.getSharedImage.mockResolvedValue({
      file: {
        storageKey: '/etc/passwd',
        volumeId: 'local',
        mimeType: 'image/jpeg'
      }
    });

    await expect(controller.image('token', {} as any)).rejects.toBeInstanceOf(BadRequestException);
  });
});
