import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { AclRulesService } from './acl-rules.service';

type AnyObj = Record<string, any>;

const RULE_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439012';
const GROUP_ID = '507f1f77bcf86cd799439013';

const makeRule = (overrides: AnyObj = {}) => ({
  _id: overrides._id ?? new Types.ObjectId(RULE_ID),
  targetType: overrides.targetType ?? 'nas',
  targetId: overrides.targetId ?? 'share-1',
  subjectType: overrides.subjectType ?? 'user',
  subjectId: overrides.subjectId ?? USER_ID,
  permission: overrides.permission ?? 'read',
  save: jest.fn().mockResolvedValue(undefined),
  deleteOne: jest.fn().mockResolvedValue(undefined)
});

describe('AclRulesService', () => {
  let aclModel: AnyObj;
  let userModel: AnyObj;
  let service: AclRulesService;

  beforeEach(() => {
    aclModel = jest.fn().mockImplementation((payload: AnyObj) => ({
      ...payload,
      _id: new Types.ObjectId(RULE_ID),
      save: jest.fn().mockResolvedValue({
        ...payload,
        _id: new Types.ObjectId(RULE_ID)
      })
    }));
    aclModel.find = jest.fn();
    aclModel.findById = jest.fn();

    userModel = {
      findById: jest.fn()
    };

    service = new AclRulesService(aclModel as any, userModel as any);
  });

  it('lists ACL rules ordered by creation date', async () => {
    const exec = jest.fn().mockResolvedValue(['rule-1']);
    const sort = jest.fn().mockReturnValue({ exec });
    aclModel.find.mockReturnValue({ sort });

    await expect(service.list()).resolves.toEqual(['rule-1']);
    expect(aclModel.find).toHaveBeenCalledWith();
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
  });

  it('creates local rules without target ids and rejects missing non-local targets', async () => {
    await expect(
      service.create({
        targetType: 'ftp',
        targetId: '   ',
        subjectType: 'user',
        subjectId: USER_ID,
        permission: 'read'
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    const created = await service.create({
      targetType: 'local',
      targetId: 'ignored',
      subjectType: 'group',
      subjectId: GROUP_ID,
      permission: 'write'
    });

    expect(aclModel).toHaveBeenCalledWith({
      targetType: 'local',
      targetId: null,
      subjectType: 'group',
      subjectId: GROUP_ID,
      permission: 'write'
    });
    expect(created).toEqual(
      expect.objectContaining({
        targetType: 'local',
        targetId: null,
        subjectType: 'group',
        permission: 'write'
      })
    );
  });

  it('updates rules, normalizes local targets and rejects blank target ids on non-local rules', async () => {
    const localRule = makeRule({ targetType: 'nas', targetId: 'share-1' });
    localRule.save.mockResolvedValue(localRule);
    aclModel.findById.mockReturnValueOnce({ exec: () => Promise.resolve(localRule) });

    const updated = await service.update(RULE_ID, {
      targetType: 'local',
      subjectType: 'group',
      subjectId: GROUP_ID,
      permission: 'deny'
    });

    expect(updated).toBe(localRule);
    expect(localRule.targetType).toBe('local');
    expect(localRule.targetId).toBeNull();
    expect(localRule.subjectType).toBe('group');
    expect(localRule.subjectId).toBe(GROUP_ID);
    expect(localRule.permission).toBe('deny');
    expect(localRule.save).toHaveBeenCalled();

    const remoteRule = makeRule({ targetType: 'module', targetId: 'notes' });
    aclModel.findById.mockReturnValueOnce({ exec: () => Promise.resolve(remoteRule) });

    await expect(
      service.update(RULE_ID, {
        targetId: '   '
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws when updating or removing a missing rule', async () => {
    aclModel.findById.mockReturnValue({ exec: () => Promise.resolve(null) });

    await expect(service.update(RULE_ID, { permission: 'write' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(RULE_ID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('removes an existing rule', async () => {
    const rule = makeRule();
    aclModel.findById.mockReturnValue({ exec: () => Promise.resolve(rule) });

    await expect(service.remove(RULE_ID)).resolves.toBeUndefined();
    expect(rule.deleteOne).toHaveBeenCalled();
  });

  it('resolves permissions with group membership and deny/write/read precedence', async () => {
    userModel.findById.mockReturnValue({
      exec: () =>
        Promise.resolve({
          groupIds: [new Types.ObjectId(GROUP_ID)]
        })
    });
    aclModel.find
      .mockReturnValueOnce({
        exec: () =>
          Promise.resolve([
            makeRule({ permission: 'read', subjectType: 'group', subjectId: GROUP_ID }),
            makeRule({ permission: 'deny' })
          ])
      })
      .mockReturnValueOnce({
        exec: () => Promise.resolve([makeRule({ permission: 'write' })])
      })
      .mockReturnValueOnce({
        exec: () => Promise.resolve([makeRule({ permission: 'read' })])
      })
      .mockReturnValueOnce({
        exec: () => Promise.resolve([])
      });

    await expect(service.resolvePermission({ userId: USER_ID, role: 'user' }, 'nas', ' share-1 ')).resolves.toBe('deny');
    expect(aclModel.find).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        targetType: 'nas',
        targetId: 'share-1',
        $or: [
          { subjectType: 'user', subjectId: USER_ID },
          { subjectType: 'group', subjectId: { $in: [GROUP_ID] } }
        ]
      })
    );

    await expect(service.resolvePermission({ userId: USER_ID, role: 'user' }, 'module', 'notes')).resolves.toBe('write');
    await expect(service.resolvePermission({ userId: USER_ID, role: 'user' }, 'ftp', 'docs')).resolves.toBe('read');
    await expect(service.resolvePermission({ userId: USER_ID, role: 'user' }, 'ftp', 'docs')).resolves.toBeNull();
  });

  it('resolves local target queries and omits group filters when the user has no groups', async () => {
    userModel.findById.mockReturnValue({
      exec: () => Promise.resolve({ groupIds: [] })
    });
    aclModel.find.mockReturnValue({
      exec: () => Promise.resolve([])
    });

    await expect(service.resolvePermission({ userId: USER_ID, role: 'user' }, 'local')).resolves.toBeNull();
    expect(aclModel.find).toHaveBeenCalledWith({
      targetType: 'local',
      $or: [{ subjectType: 'user', subjectId: USER_ID }],
      $and: [{ $or: [{ targetId: null }, { targetId: { $exists: false } }] }]
    });
  });

  it('applies access rules for deny, write, read and admin fallback', async () => {
    const resolvePermissionSpy = jest.spyOn(service, 'resolvePermission');

    resolvePermissionSpy.mockResolvedValueOnce('deny');
    await expect(service.canAccess({ userId: USER_ID, role: 'user' }, 'nas', 'share-1', 'read')).resolves.toBe(false);

    resolvePermissionSpy.mockResolvedValueOnce('write');
    await expect(service.canAccess({ userId: USER_ID, role: 'user' }, 'nas', 'share-1', 'write')).resolves.toBe(true);

    resolvePermissionSpy.mockResolvedValueOnce('read');
    await expect(service.canAccess({ userId: USER_ID, role: 'user' }, 'nas', 'share-1', 'read')).resolves.toBe(true);

    resolvePermissionSpy.mockResolvedValueOnce('read');
    await expect(service.canAccess({ userId: USER_ID, role: 'user' }, 'nas', 'share-1', 'write')).resolves.toBe(false);

    resolvePermissionSpy.mockResolvedValueOnce(null);
    await expect(service.canAccess({ userId: USER_ID, role: 'admin' }, 'nas', 'share-1', 'read')).resolves.toBe(true);

    resolvePermissionSpy.mockResolvedValueOnce(null);
    await expect(service.canAccess({ userId: USER_ID, role: 'admin' }, 'nas', 'share-1', 'write')).resolves.toBe(false);

    resolvePermissionSpy.mockResolvedValueOnce(null);
    await expect(service.canAccess({ userId: USER_ID, role: 'user' }, 'nas', 'share-1', 'read')).resolves.toBe(false);
  });
});
