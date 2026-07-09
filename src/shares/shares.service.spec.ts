import { BadRequestException, GoneException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { SharesService } from './shares.service';
import { ShareTargetType } from './dto/create-share.dto';

type AnyObj = Record<string, any>;

const execResult = <T>(value: T) => ({
  exec: jest.fn().mockResolvedValue(value)
});

const sortedExecResult = <T>(value: T) => ({
  sort: jest.fn().mockReturnValue(execResult(value))
});

const makeShare = (overrides: AnyObj = {}) => ({
  _id: { toString: () => overrides.id ?? 'share-1' },
  token: overrides.token ?? 'share-token',
  targetType: overrides.targetType ?? ShareTargetType.File,
  targetId: overrides.targetId ?? '507f1f77bcf86cd799439012',
  expiresAt: overrides.expiresAt ?? null,
  revokedAt: overrides.revokedAt ?? null,
  createdAt: overrides.createdAt ?? new Date('2026-07-09T11:00:00.000Z'),
  save: jest.fn().mockResolvedValue(undefined)
});

const makeFile = (overrides: AnyObj = {}) => ({
  _id: { toString: () => overrides.id ?? '507f1f77bcf86cd799439012' },
  ownerId: new Types.ObjectId(overrides.ownerId ?? '507f1f77bcf86cd799439011'),
  isFolder: overrides.isFolder ?? false,
  name: overrides.name ?? 'report.pdf',
  mimeType: overrides.mimeType ?? 'application/pdf',
  size: overrides.size ?? 42,
  storageKey: overrides.storageKey ?? 'files/report.pdf',
  volumeId: overrides.volumeId ?? 'local',
  deletedAt: overrides.deletedAt ?? null
});

describe('SharesService', () => {
  let service: SharesService;
  let shareModel: AnyObj;
  let fileModel: AnyObj;
  let noteModel: AnyObj;
  let photoModel: AnyObj;
  let eventModel: AnyObj;
  let albumModel: AnyObj;
  let albumImageModel: AnyObj;
  let nextShareSave: (() => Promise<any>) | null;

  beforeEach(() => {
    nextShareSave = null;

    shareModel = function ShareModel(this: AnyObj, payload: AnyObj) {
      Object.assign(this, payload);
      this._id = payload._id ?? { toString: () => 'share-created' };
      this.createdAt = payload.createdAt ?? new Date('2026-07-09T11:00:00.000Z');
      this.save = jest.fn().mockImplementation(async () => {
        if (nextShareSave) {
          return nextShareSave();
        }
        return this;
      });
    };
    shareModel.findOne = jest.fn();
    shareModel.findById = jest.fn();
    shareModel.find = jest.fn();
    shareModel.exists = jest.fn();

    fileModel = { findOne: jest.fn() };
    noteModel = { findOne: jest.fn() };
    photoModel = { findOne: jest.fn() };
    eventModel = { findOne: jest.fn() };
    albumModel = { findOne: jest.fn() };
    albumImageModel = { find: jest.fn(), exists: jest.fn() };

    service = new SharesService(
      shareModel as any,
      fileModel as any,
      noteModel as any,
      photoModel as any,
      eventModel as any,
      albumModel as any,
      albumImageModel as any
    );
  });

  it('reuses an existing owned share without creating a new token', async () => {
    fileModel.findOne.mockReturnValueOnce(execResult(makeFile()));
    shareModel.findOne.mockReturnValueOnce(execResult(makeShare()));

    await expect(
      service.ensureShare('507f1f77bcf86cd799439011', {
        targetType: ShareTargetType.File,
        targetId: '507f1f77bcf86cd799439012'
      } as any)
    ).resolves.toEqual({
      id: 'share-1',
      token: 'share-token',
      targetType: ShareTargetType.File,
      targetId: '507f1f77bcf86cd799439012',
      expiresAt: null,
      revokedAt: null,
      createdAt: '2026-07-09T11:00:00.000Z'
    });

    expect(shareModel.exists).not.toHaveBeenCalled();
  });

  it('handles duplicate share creation races and rejects unowned targets', async () => {
    fileModel.findOne
      .mockReturnValueOnce(execResult(makeFile()))
      .mockReturnValueOnce(execResult(null));
    shareModel.findOne
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(makeShare({ token: 'race-token' })));
    shareModel.exists.mockResolvedValue(false);
    nextShareSave = async () => {
      throw { code: 11000 };
    };

    await expect(
      service.ensureShare('507f1f77bcf86cd799439011', {
        targetType: ShareTargetType.File,
        targetId: '507f1f77bcf86cd799439012'
      } as any)
    ).resolves.toEqual(
      expect.objectContaining({
        token: 'race-token'
      })
    );

    await expect(
      service.ensureShare('507f1f77bcf86cd799439011', {
        targetType: ShareTargetType.File,
        targetId: '507f1f77bcf86cd799439099'
      } as any)
    ).rejects.toThrow(new NotFoundException('File not found'));
  });

  it('updates, revokes and reactivates a share only after ownership checks', async () => {
    const updatable = makeShare({
      targetType: ShareTargetType.File,
      targetId: '507f1f77bcf86cd799439012',
      expiresAt: null,
      revokedAt: new Date('2026-07-01T00:00:00.000Z')
    });
    shareModel.findById
      .mockReturnValueOnce(execResult(updatable))
      .mockReturnValueOnce(execResult(updatable))
      .mockReturnValueOnce(execResult(updatable));
    fileModel.findOne
      .mockReturnValue(execResult(makeFile()));
    jest.spyOn(service as any, 'generateUniqueToken').mockResolvedValue('new-token');

    await expect(
      service.updateShare('507f1f77bcf86cd799439011', 'share-1', {
        expiresAt: '2026-08-01T00:00:00.000Z'
      } as any)
    ).resolves.toEqual(expect.objectContaining({ expiresAt: '2026-08-01T00:00:00.000Z' }));
    expect(updatable.expiresAt?.toISOString()).toBe('2026-08-01T00:00:00.000Z');

    await expect(service.revokeShare('507f1f77bcf86cd799439011', 'share-1')).resolves.toEqual({ ok: true });
    expect(updatable.revokedAt).toBeInstanceOf(Date);

    await expect(service.reactivateShare('507f1f77bcf86cd799439011', 'share-1')).resolves.toEqual(
      expect.objectContaining({
        token: 'new-token',
        expiresAt: null,
        revokedAt: null
      })
    );
  });

  it('filters inaccessible targets from the share list and rejects invalid target types', async () => {
    shareModel.find.mockReturnValueOnce(
      sortedExecResult([
        makeShare({ id: 's1', targetId: '507f1f77bcf86cd799439012', token: 'visible-token' }),
        makeShare({ id: 's2', targetId: 'bad-object-id', token: 'hidden-invalid' }),
        makeShare({ id: 's3', targetId: '507f1f77bcf86cd799439099', token: 'hidden-missing' })
      ])
    );
    fileModel.findOne
      .mockReturnValueOnce(execResult(makeFile({ name: 'visible.pdf' })))
      .mockReturnValueOnce(execResult(null));

    await expect(service.listShares('507f1f77bcf86cd799439011')).resolves.toEqual([
      {
        id: 's1',
        token: 'visible-token',
        targetType: ShareTargetType.File,
        targetId: '507f1f77bcf86cd799439012',
        targetName: 'visible.pdf',
        expiresAt: null,
        revokedAt: null,
        createdAt: '2026-07-09T11:00:00.000Z'
      }
    ]);

    await expect(
      (service as any).assertTargetOwned('507f1f77bcf86cd799439011', 'weird-target', '507f1f77bcf86cd799439012')
    ).rejects.toThrow(new BadRequestException('Unknown target type'));
  });

  it('blocks revoked or expired public shares and returns safe public file payloads', async () => {
    shareModel.findOne
      .mockReturnValueOnce(execResult(makeShare({ revokedAt: new Date('2026-07-09T10:00:00.000Z') })))
      .mockReturnValueOnce(execResult(makeShare({ expiresAt: new Date('2026-07-01T00:00:00.000Z') })))
      .mockReturnValueOnce(execResult(makeShare({ token: 'public-token' })));
    fileModel.findOne.mockReturnValueOnce(execResult(makeFile()));

    await expect(service.resolvePublicShare('revoked-token')).rejects.toThrow(
      new GoneException({ code: 'revoked', message: 'Share revoked' })
    );
    await expect(service.resolvePublicShare('expired-token')).rejects.toThrow(
      new GoneException({ code: 'expired', message: 'Share expired' })
    );
    await expect(service.resolvePublicShare('public-token')).resolves.toEqual({
      targetType: ShareTargetType.File,
      target: {
        name: 'report.pdf',
        mimeType: 'application/pdf',
        size: 42,
        downloadUrl: '/s/public-token/download'
      }
    });
  });
});
