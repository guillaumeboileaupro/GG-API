import { BadRequestException, ConflictException, NotFoundException, StreamableFile } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminController } from './admin.controller';
import { AdminOnlyGuard } from '../common/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

type AnyObj = Record<string, any>;

const makeCountModel = (count: number) => ({
  countDocuments: jest.fn().mockReturnValue({
    exec: jest.fn().mockResolvedValue(count)
  })
});

const makeResponse = () => ({
  setHeader: jest.fn()
});

describe('AdminController', () => {
  let controller: AdminController;
  let users: AnyObj;
  let groups: AnyObj;
  let acl: AnyObj;
  let makeLogs: AnyObj;
  let errorLogs: AnyObj;
  let storageRedundancy: AnyObj;
  let securityEvents: AnyObj;

  beforeEach(() => {
    users = {
      list: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      resetPassword: jest.fn(),
      toggleActive: jest.fn(),
      remove: jest.fn()
    };
    groups = {
      list: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMembers: jest.fn(),
      remove: jest.fn()
    };
    acl = {
      list: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      remove: jest.fn()
    };
    makeLogs = {
      list: jest.fn(),
      listAll: jest.fn()
    };
    errorLogs = {
      list: jest.fn(),
      listAll: jest.fn()
    };
    storageRedundancy = {
      getStatus: jest.fn(),
      listRuns: jest.fn(),
      sync: jest.fn(),
      verify: jest.fn(),
      repair: jest.fn()
    };
    securityEvents = {
      list: jest.fn()
    };

    controller = new AdminController(
      users as any,
      groups as any,
      acl as any,
      makeLogs as any,
      errorLogs as any,
      storageRedundancy as any,
      securityEvents as any,
      makeCountModel(11) as any,
      makeCountModel(7) as any,
      makeCountModel(5) as any
    );
  });

  it('declares JWT and admin guards on the controller', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController) as Array<AnyObj>;

    expect(guards).toEqual([JwtAuthGuard, AdminOnlyGuard]);
  });

  it('returns admin stats from the injected models', async () => {
    await expect(controller.stats()).resolves.toEqual({
      usersCount: 11,
      groupsCount: 7,
      rulesCount: 5
    });
  });

  it('delegates destructive actions and group creation to services', async () => {
    users.remove.mockResolvedValue(undefined);
    groups.remove.mockResolvedValue(undefined);
    acl.remove.mockResolvedValue(undefined);
    groups.create.mockResolvedValue({ id: 'group-1' });

    await expect(controller.deleteUser('user-1')).resolves.toEqual({ ok: true });
    await expect(controller.deleteGroup('group-1')).resolves.toEqual({ ok: true });
    await expect(controller.deleteAcl('acl-1')).resolves.toEqual({ ok: true });
    await expect(controller.createGroup({ userId: 'admin-1' }, { name: 'Ops' } as any)).resolves.toEqual({ id: 'group-1' });

    expect(users.remove).toHaveBeenCalledWith('user-1');
    expect(groups.remove).toHaveBeenCalledWith('group-1');
    expect(acl.remove).toHaveBeenCalledWith('acl-1');
    expect(groups.create).toHaveBeenCalledWith('admin-1', { name: 'Ops' });
  });

  it('preserves service exceptions on admin mutations', async () => {
    users.remove.mockRejectedValue(new NotFoundException('User not found'));
    groups.create.mockRejectedValue(new ConflictException('Group name already exists'));

    await expect(controller.deleteUser('missing-user')).rejects.toThrow('User not found');
    await expect(controller.createGroup({ userId: 'admin-1' }, { name: 'Ops' } as any)).rejects.toThrow(
      'Group name already exists'
    );
  });

  it('maps ACL responses to safe DTOs only', async () => {
    const aclDoc = {
      _id: { toString: () => 'acl-1' },
      targetType: 'file',
      targetId: 'target-1',
      subjectType: 'group',
      subjectId: 'group-1',
      permission: 'read',
      createdAt: new Date('2026-07-10T08:00:00.000Z'),
      secret: 'should-not-leak',
      internalNote: 'hidden'
    };
    acl.list.mockResolvedValue([aclDoc]);
    acl.create.mockResolvedValue(aclDoc);
    acl.update.mockResolvedValue({
      ...aclDoc,
      permission: 'write'
    });

    await expect(controller.listAcl()).resolves.toEqual([
      {
        id: 'acl-1',
        targetType: 'file',
        targetId: 'target-1',
        subjectType: 'group',
        subjectId: 'group-1',
        permission: 'read',
        createdAt: '2026-07-10T08:00:00.000Z'
      }
    ]);
    await expect(controller.createAcl({ permission: 'read' } as any)).resolves.toEqual({
      id: 'acl-1',
      targetType: 'file',
      targetId: 'target-1',
      subjectType: 'group',
      subjectId: 'group-1',
      permission: 'read',
      createdAt: '2026-07-10T08:00:00.000Z'
    });
    await expect(controller.updateAcl('acl-1', { permission: 'write' } as any)).resolves.toEqual({
      id: 'acl-1',
      targetType: 'file',
      targetId: 'target-1',
      subjectType: 'group',
      subjectId: 'group-1',
      permission: 'write',
      createdAt: '2026-07-10T08:00:00.000Z'
    });
  });

  it('rejects inverted export date ranges and sanitizes make-log export headers', async () => {
    const res = makeResponse();

    await expect(
      controller.exportMakeLogs('2026-07-10', '2026-07-01', 'success', 'target', undefined, res as any)
    ).rejects.toThrow(new BadRequestException(`'from' must be lower or equal to 'to'`));

    makeLogs.listAll.mockReturnValue({
      logFile: '/tmp/make-history.jsonl',
      total: 1,
      items: [{ runId: 'run-1' }]
    });

    const result = await controller.exportMakeLogs(
      undefined,
      undefined,
      'failure',
      'bad"\nname',
      'réseau admin',
      res as any
    );

    expect(result).toBeInstanceOf(StreamableFile);
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/gzip');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('filename="make-logs-all-status-failure-target-bad-name-q-reseau-admin.json.gz"')
    );
    expect(makeLogs.listAll).toHaveBeenCalledWith({
      status: 'failure',
      target: 'bad"\nname',
      q: 'réseau admin',
      fromTs: undefined,
      toTs: undefined
    });
  });

  it('maps security events safely and parses severity filters', async () => {
    securityEvents.list.mockResolvedValue([
      {
        _id: { toString: () => 'evt-1' },
        type: 'origin_check_failed',
        severity: 'alert',
        timestamp: new Date('2026-07-09T08:00:00.000Z'),
        message: 'origin denied',
        ip: '127.0.0.1',
        requestId: 'req-1',
        userId: 'user-1',
        emailMasked: 'us***@example.com',
        path: '/admin',
        method: 'POST',
        userAgent: 'jest',
        metadata: { a: 1 }
      },
      {
        _id: { toString: () => 'evt-2' }
      }
    ]);

    await expect(controller.listSecurityEvents('25', 'alert', 'origin_check_failed', '127.0.0.1')).resolves.toEqual([
      {
        id: 'evt-1',
        type: 'origin_check_failed',
        severity: 'alert',
        timestamp: '2026-07-09T08:00:00.000Z',
        message: 'origin denied',
        ip: '127.0.0.1',
        requestId: 'req-1',
        userId: 'user-1',
        emailMasked: 'us***@example.com',
        path: '/admin',
        method: 'POST',
        userAgent: 'jest',
        metadata: { a: 1 }
      },
      {
        id: 'evt-2',
        type: '',
        severity: 'warn',
        timestamp: '',
        message: '',
        ip: '',
        requestId: '',
        userId: '',
        emailMasked: '',
        path: '',
        method: '',
        userAgent: '',
        metadata: {}
      }
    ]);

    expect(securityEvents.list).toHaveBeenCalledWith({
      limit: 25,
      severity: 'alert',
      type: 'origin_check_failed',
      ip: '127.0.0.1'
    });
  });

  it('delegates storage redundancy actions with parsed limits', async () => {
    storageRedundancy.listRuns.mockResolvedValue([{ id: 'run-1' }]);
    storageRedundancy.repair.mockResolvedValue({ ok: true });

    await expect(controller.listStorageRedundancyRuns('20')).resolves.toEqual([{ id: 'run-1' }]);
    await expect(controller.runStorageRedundancyRepair({ target: 'disk2', source: 'disk1' } as any)).resolves.toEqual({
      ok: true
    });

    expect(storageRedundancy.listRuns).toHaveBeenCalledWith(20);
    expect(storageRedundancy.repair).toHaveBeenCalledWith('disk2', 'disk1');
  });
});
