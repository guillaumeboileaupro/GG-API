import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as fsModule from 'fs';
import { promises as fs } from 'fs';
import { Readable } from 'stream';
import { Types } from 'mongoose';
import { appConfig } from '../common/config';
import { resolveThumbnailPath } from '../common/storage-path';
import { PhotosService } from './photos.service';

type AnyObj = Record<string, any>;

jest.mock('fs', () => {
  const actual = jest.requireActual('fs');
  const { Readable: StreamReadable } = jest.requireActual('stream');
  return {
    ...actual,
    existsSync: jest.fn(() => true),
    mkdirSync: jest.fn(),
    createReadStream: jest.fn(() => StreamReadable.from([])),
    promises: {
      ...actual.promises,
      access: jest.fn().mockResolvedValue(undefined)
    }
  };
});

const USER_ID = '507f1f77bcf86cd799439011';
const FILE_ID = '507f1f77bcf86cd799439012';
const PHOTO_ID = '507f1f77bcf86cd799439013';

const makeFile = (overrides: AnyObj = {}) => ({
  _id: overrides._id ?? new Types.ObjectId(FILE_ID),
  ownerId: overrides.ownerId ?? new Types.ObjectId(USER_ID),
  folderId: overrides.folderId ?? new Types.ObjectId('507f1f77bcf86cd799439014'),
  isFolder: false,
  name: overrides.name ?? 'image.jpg',
  mimeType: overrides.mimeType ?? 'image/jpeg',
  size: overrides.size ?? 1024,
  storageKey: overrides.storageKey ?? 'files/image.jpg',
  volumeId: overrides.volumeId ?? 'local'
});

const makePhoto = (overrides: AnyObj = {}) => {
  const photo: AnyObj = {
    _id: overrides._id ?? new Types.ObjectId(PHOTO_ID),
    ownerId: overrides.ownerId ?? new Types.ObjectId(USER_ID),
    fileId: overrides.fileId ?? new Types.ObjectId(FILE_ID),
    filename: overrides.filename ?? 'image.jpg',
    originalName: overrides.originalName ?? 'IMG_0001.jpg',
    mimeType: overrides.mimeType ?? 'image/jpeg',
    size: overrides.size ?? 1024,
    path: overrides.path ?? 'files/image.jpg',
    isDeleted: overrides.isDeleted ?? false,
    takenAt: overrides.takenAt,
    exif: overrides.exif,
    width: overrides.width,
    height: overrides.height,
    description: overrides.description ?? '',
    locationName: overrides.locationName ?? '',
    locationCity: overrides.locationCity ?? '',
    locationCountry: overrides.locationCountry ?? '',
    locationLat: overrides.locationLat ?? null,
    locationLng: overrides.locationLng ?? null,
    locationPlaceId: overrides.locationPlaceId ?? '',
    manualKeywords: overrides.manualKeywords ?? [],
    isFavorite: overrides.isFavorite ?? false,
    aiKeywords: overrides.aiKeywords ?? [],
    aiCaption: overrides.aiCaption ?? '',
    aiSource: overrides.aiSource ?? '',
    aiUpdatedAt: overrides.aiUpdatedAt,
    createdAt: overrides.createdAt ?? new Date('2026-07-09T15:00:00.000Z'),
    updatedAt: overrides.updatedAt ?? new Date('2026-07-09T15:30:00.000Z')
  };
  photo.save = jest.fn().mockResolvedValue(photo);
  photo.toObject = jest.fn(() => ({ ...photo }));
  return photo;
};

describe('PhotosService', () => {
  let service: PhotosService;
  let photoModel: AnyObj;
  let driveService: AnyObj;
  let albumsService: AnyObj;
  let photoAiService: AnyObj;
  let thumbnailQueue: AnyObj;
  let originalAutoAnalyzeOnSearch: boolean;
  let originalSearchAnalyzeLimit: number;

  beforeEach(() => {
    originalAutoAnalyzeOnSearch = appConfig.photoAiAutoAnalyzeOnSearch;
    originalSearchAnalyzeLimit = appConfig.photoAiSearchAnalyzeLimit;

    photoModel = function PhotoModel(this: AnyObj, payload: AnyObj) {
      Object.assign(this, makePhoto(payload));
      this.save = jest.fn().mockResolvedValue(this);
      this.toObject = jest.fn(() => ({ ...this }));
    };
    photoModel.find = jest.fn();
    photoModel.findOne = jest.fn();
    photoModel.countDocuments = jest.fn();

    driveService = {
      findOwnedById: jest.fn(),
      findOwnedByIds: jest.fn(),
      resolveReadableStoragePath: jest.fn(),
      softDelete: jest.fn(),
      getOrCreateFolderByName: jest.fn(),
      createFile: jest.fn(),
      findOwnedByStorageKey: jest.fn(),
      createFileDocument: jest.fn()
    };
    albumsService = {
      getOrCreateByName: jest.fn(),
      addImages: jest.fn(),
      findByName: jest.fn(),
      removeImage: jest.fn()
    };
    photoAiService = {
      analyze: jest.fn()
    };
    thumbnailQueue = {
      add: jest.fn().mockResolvedValue(undefined)
    };

    service = new PhotosService(
      photoModel as any,
      driveService as any,
      albumsService as any,
      photoAiService as any,
      thumbnailQueue as any
    );

    appConfig.photoAiAutoAnalyzeOnSearch = false;
    appConfig.photoAiSearchAnalyzeLimit = 0;
  });

  afterEach(() => {
    appConfig.photoAiAutoAnalyzeOnSearch = originalAutoAnalyzeOnSearch;
    appConfig.photoAiSearchAnalyzeLimit = originalSearchAnalyzeLimit;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('creates a photo from an owned drive file and syncs the favorite album', async () => {
    const file = makeFile();
    driveService.findOwnedById.mockResolvedValueOnce(file);
    driveService.resolveReadableStoragePath.mockResolvedValueOnce({
      fullPath: '/tmp/storage/files/image.jpg',
      volumeId: 'local'
    });
    albumsService.getOrCreateByName.mockResolvedValueOnce({ id: 'album-1' });
    albumsService.addImages.mockResolvedValueOnce(undefined);
    (fsModule.existsSync as jest.Mock).mockReturnValue(false);
    const enqueueSpy = jest.spyOn(service as any, 'enqueueThumbnail').mockResolvedValue(undefined);

    await expect(
      service.create(USER_ID, {
        fileId: FILE_ID,
        description: 'Shot',
        manualKeywords: ['  Sunset ', 'sunset', ' mer '],
        isFavorite: true
      } as any)
    ).resolves.toEqual(
      expect.objectContaining({
        fileId: FILE_ID,
        originalName: 'image.jpg',
        manualKeywords: ['Sunset', 'mer'],
        isFavorite: true
      })
    );

    expect(fsModule.mkdirSync).toHaveBeenCalled();
    expect(enqueueSpy).toHaveBeenCalledWith(
      '/tmp/storage/files/image.jpg',
      resolveThumbnailPath(FILE_ID, 'local')
    );
    expect(albumsService.getOrCreateByName).toHaveBeenCalledWith(USER_ID, 'Favoris');
    expect(albumsService.addImages).toHaveBeenCalledWith(USER_ID, 'album-1', [PHOTO_ID]);
  });

  it('updates photo metadata, normalizes keywords and syncs favorite changes only when requested', async () => {
    const photo = makePhoto({ manualKeywords: ['old'], isFavorite: false });
    const file = makeFile();
    jest.spyOn(service, 'findOwned').mockResolvedValue(photo as any);
    driveService.findOwnedById.mockResolvedValueOnce(file);
    const favoriteSpy = jest.spyOn(service as any, 'syncFavoriteAlbum').mockResolvedValue(undefined);

    await expect(
      service.updateMetadata(USER_ID, PHOTO_ID, {
        description: 'Updated',
        locationCity: 'Paris',
        manualKeywords: ['  Plage ', 'plage', '', 'Été'],
        isFavorite: true
      } as any)
    ).resolves.toEqual(
      expect.objectContaining({
        description: 'Updated',
        locationCity: 'Paris',
        manualKeywords: ['Plage', 'Été'],
        isFavorite: true
      })
    );

    expect(favoriteSpy).toHaveBeenCalledWith(USER_ID, PHOTO_ID, true);

    driveService.findOwnedById.mockResolvedValueOnce(file);
    await service.updateMetadata(USER_ID, PHOTO_ID, { description: 'Again' } as any);
    expect(favoriteSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects empty AI keyword searches and returns scored owned results', async () => {
    await expect(service.searchByAiKeywords(USER_ID, ' , ;  ')).rejects.toThrow(
      new BadRequestException('At least one keyword is required')
    );

    const photo = makePhoto({
      aiKeywords: [{ label: 'sunset beach', score: 0.9 }],
      aiCaption: 'Sunset over the beach',
      originalName: 'summer-beach.jpg'
    });
    const file = makeFile();
    photoModel.find.mockReturnValueOnce({
      sort: jest.fn().mockReturnValue({
        limit: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([photo])
        })
      })
    });
    driveService.findOwnedByIds.mockResolvedValueOnce([file]);

    await expect(service.searchByAiKeywords(USER_ID, 'sunset, beach', 10)).resolves.toEqual(
      expect.objectContaining({
        keywords: ['sunset', 'beach'],
        total: 1,
        items: [
          expect.objectContaining({
            matches: expect.arrayContaining(['sunset', 'beach'])
          })
        ]
      })
    );
  });

  it('soft-deletes an owned photo and propagates the delete to drive', async () => {
    const photo = makePhoto();
    jest.spyOn(service, 'findOwned').mockResolvedValue(photo as any);

    await expect(service.softDelete(USER_ID, PHOTO_ID)).resolves.toBeUndefined();

    expect(photo.isDeleted).toBe(true);
    expect(photo.save).toHaveBeenCalled();
    expect(driveService.softDelete).toHaveBeenCalledWith(USER_ID, FILE_ID);
  });

  it('updates linked photo metadata when the drive file changes and ignores missing links', async () => {
    const photo = makePhoto();
    const updatedFile = makeFile({
      name: 'renamed.jpg',
      mimeType: 'image/png',
      size: 2048,
      storageKey: 'files/renamed.jpg'
    });

    photoModel.findOne
      .mockReturnValueOnce({
        exec: jest.fn().mockResolvedValue(null)
      })
      .mockReturnValueOnce({
        exec: jest.fn().mockResolvedValue(photo)
      });

    await expect(service.syncFromDriveFileUpdate(USER_ID, updatedFile as any)).resolves.toBeUndefined();
    expect(photo.save).not.toHaveBeenCalled();

    await expect(service.syncFromDriveFileUpdate(USER_ID, updatedFile as any)).resolves.toBeUndefined();
    expect(photo.originalName).toBe('renamed.jpg');
    expect(photo.mimeType).toBe('image/png');
    expect(photo.size).toBe(2048);
    expect(photo.path).toBe('files/renamed.jpg');
    expect(photo.save).toHaveBeenCalled();
  });

  it('returns the original file stream only for an owned readable photo', async () => {
    const photo = makePhoto();
    const file = makeFile();
    const stream = Readable.from(['binary']);
    jest.spyOn(service, 'findOwned').mockResolvedValue(photo as any);
    driveService.findOwnedById.mockResolvedValueOnce(file);
    driveService.resolveReadableStoragePath.mockResolvedValueOnce({
      fullPath: '/tmp/storage/files/image.jpg',
      volumeId: 'local'
    });
    (fs.access as jest.Mock).mockResolvedValue(undefined);
    (fsModule.createReadStream as jest.Mock).mockReturnValue(stream as any);

    await expect(service.getOriginalStream(USER_ID, PHOTO_ID)).resolves.toEqual({
      stream,
      mimeType: 'image/jpeg'
    });
  });

  it('regenerates a thumbnail when missing and then returns the stream', async () => {
    const photo = makePhoto();
    const file = makeFile();
    const stream = Readable.from(['thumb']);
    jest.spyOn(service, 'findOwned').mockResolvedValue(photo as any);
    driveService.findOwnedById.mockResolvedValueOnce(file);
    driveService.resolveReadableStoragePath.mockResolvedValueOnce({
      fullPath: '/tmp/storage/files/image.jpg',
      volumeId: 'local'
    });
    (fs.access as jest.Mock).mockRejectedValueOnce(new Error('missing'));
    (fsModule.existsSync as jest.Mock).mockReturnValue(false);
    const generateSpy = jest.spyOn(service as any, 'generateThumbnail').mockResolvedValue(undefined);
    (fsModule.createReadStream as jest.Mock).mockReturnValue(stream as any);

    await expect(service.getThumbnailStream(USER_ID, PHOTO_ID)).resolves.toBe(stream);

    expect(fsModule.mkdirSync).toHaveBeenCalled();
    expect(generateSpy).toHaveBeenCalledWith(
      '/tmp/storage/files/image.jpg',
      resolveThumbnailPath(FILE_ID, 'local')
    );
  });

  it('throws when a photo is not owned or already deleted', async () => {
    photoModel.findOne.mockReturnValueOnce({
      exec: jest.fn().mockResolvedValue(null)
    });

    await expect(service.findOwned(USER_ID, PHOTO_ID)).rejects.toThrow(new NotFoundException('Photo not found'));
  });
});
