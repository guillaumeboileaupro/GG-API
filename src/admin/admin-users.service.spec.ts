import * as bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import { AdminUsersService } from './admin-users.service';

jest.mock('bcryptjs', () => ({
  hash: jest.fn()
}));

type AnyObj = Record<string, any>;

const USER_ID = '507f1f77bcf86cd799439011';
const GROUP_ID = '507f1f77bcf86cd799439012';

const makeUser = (overrides: AnyObj = {}) => ({
  _id: overrides._id ?? new Types.ObjectId(USER_ID),
  email: overrides.email ?? 'user@example.com',
  passwordHash: overrides.passwordHash ?? 'hashed-password',
  displayName: overrides.displayName ?? 'Test User',
  role: overrides.role ?? 'user',
  groupIds: overrides.groupIds ?? [new Types.ObjectId(GROUP_ID)],
  isActive: overrides.isActive ?? true,
  featureFlags: overrides.featureFlags ?? { drive: false },
  createdAt: overrides.createdAt ?? new Date('2026-07-10T08:00:00.000Z'),
  mfaSecretEnc: overrides.mfaSecretEnc ?? 'enc-secret',
  mfaSecretIv: overrides.mfaSecretIv ?? 'enc-iv',
  mfaSecretTag: overrides.mfaSecretTag ?? 'enc-tag',
  resetTokenHash: overrides.resetTokenHash ?? 'reset-hash',
  resetCodeHash: overrides.resetCodeHash ?? 'reset-code-hash',
  save: jest.fn().mockResolvedValue(undefined),
  deleteOne: jest.fn().mockResolvedValue(undefined)
});

describe('AdminUsersService', () => {
  let service: AdminUsersService;
  let userModel: AnyObj;
  let groupModel: AnyObj;
  let vaultwardenBridge: AnyObj;

  beforeEach(() => {
    userModel = jest.fn().mockImplementation((payload: AnyObj) => ({
      ...makeUser({
        _id: new Types.ObjectId('507f1f77bcf86cd799439099'),
        email: payload.email,
        passwordHash: payload.passwordHash,
        displayName: payload.displayName,
        role: payload.role,
        groupIds: payload.groupIds,
        isActive: payload.isActive,
        featureFlags: payload.featureFlags
      }),
      save: jest.fn().mockResolvedValue(
        makeUser({
          _id: new Types.ObjectId('507f1f77bcf86cd799439099'),
          email: payload.email,
          passwordHash: payload.passwordHash,
          displayName: payload.displayName,
          role: payload.role,
          groupIds: payload.groupIds,
          isActive: payload.isActive,
          featureFlags: payload.featureFlags
        })
      )
    }));
    userModel.find = jest.fn();
    userModel.findOne = jest.fn();
    userModel.findById = jest.fn();

    groupModel = {
      find: jest.fn(),
      updateMany: jest.fn().mockResolvedValue(undefined)
    };

    vaultwardenBridge = {
      autoProvisionUser: jest.fn().mockResolvedValue(undefined)
    };

    service = new AdminUsersService(userModel as any, groupModel as any, vaultwardenBridge as any);
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-from-bcrypt');
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('list returns sanitized admin user DTOs without auth or reset secrets', async () => {
    const user = makeUser();
    userModel.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue([user])
      })
    });

    const result = await service.list();

    expect(result).toEqual([
      expect.objectContaining({
        id: USER_ID,
        name: 'Test User',
        email: 'user@example.com',
        role: 'user',
        groupIds: [GROUP_ID],
        isActive: true,
        createdAt: new Date('2026-07-10T08:00:00.000Z'),
        featureFlags: expect.objectContaining({
          drive: false,
          files: true,
          notes: true
        })
      })
    ]);
    expect(result[0]).not.toHaveProperty('passwordHash');
    expect(result[0]).not.toHaveProperty('mfaSecretEnc');
    expect(result[0]).not.toHaveProperty('mfaSecretIv');
    expect(result[0]).not.toHaveProperty('mfaSecretTag');
    expect(result[0]).not.toHaveProperty('resetTokenHash');
    expect(result[0]).not.toHaveProperty('resetCodeHash');
  });

  it('create hashes the password but only returns a sanitized DTO', async () => {
    userModel.findOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null)
    });
    groupModel.find.mockReturnValue({
      exec: jest.fn().mockResolvedValue([{ _id: new Types.ObjectId(GROUP_ID) }])
    });

    const result = await service.create({
      name: '  Alice Admin  ',
      email: ' Alice@example.com ',
      password: 'PlainSecret123!',
      role: 'admin',
      groupIds: [GROUP_ID],
      featureFlags: { drive: false }
    });

    expect(bcrypt.hash).toHaveBeenCalledWith('PlainSecret123!', 10);
    expect(userModel).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'alice@example.com',
        passwordHash: 'hashed-from-bcrypt',
        displayName: 'Alice Admin',
        role: 'admin'
      })
    );
    expect(vaultwardenBridge.autoProvisionUser).toHaveBeenCalledWith('507f1f77bcf86cd799439099', 'admin');
    expect(result).toEqual(
      expect.objectContaining({
        id: '507f1f77bcf86cd799439099',
        email: 'alice@example.com',
        name: 'Alice Admin',
        role: 'admin'
      })
    );
    expect(result).not.toHaveProperty('passwordHash');
    expect(result).not.toHaveProperty('mfaSecretEnc');
    expect(result).not.toHaveProperty('resetTokenHash');
  });

  it('update and toggleActive keep sensitive fields out of returned DTOs', async () => {
    const user = makeUser();
    user.save = jest.fn().mockResolvedValue(user);
    userModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(user)
    });
    userModel.findOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null)
    });
    groupModel.find.mockReturnValue({
      exec: jest.fn().mockResolvedValue([{ _id: new Types.ObjectId(GROUP_ID) }])
    });

    const updated = await service.update(USER_ID, {
      email: ' updated@example.com ',
      name: ' Updated User ',
      groupIds: [GROUP_ID]
    });
    const toggled = await service.toggleActive(USER_ID);

    expect(updated).toEqual(
      expect.objectContaining({
        id: USER_ID,
        email: 'updated@example.com',
        name: 'Updated User'
      })
    );
    expect(updated).not.toHaveProperty('passwordHash');
    expect(updated).not.toHaveProperty('mfaSecretEnc');
    expect(toggled).toEqual(
      expect.objectContaining({
        id: USER_ID,
        isActive: false
      })
    );
    expect(toggled).not.toHaveProperty('passwordHash');
    expect(toggled).not.toHaveProperty('resetTokenHash');
  });

  it('resetPassword rotates the stored hash and only returns an ephemeral temp password', async () => {
    const user = makeUser();
    user.save = jest.fn().mockResolvedValue(user);
    userModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(user)
    });

    const result = await service.resetPassword(USER_ID);

    expect(bcrypt.hash).toHaveBeenCalledWith(result.tempPassword, 10);
    expect(user.passwordHash).toBe('hashed-from-bcrypt');
    expect(user.save).toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      tempPassword: expect.any(String)
    });
    expect(result).not.toHaveProperty('passwordHash');
    expect(result.tempPassword.length).toBeGreaterThanOrEqual(8);
  });
});
