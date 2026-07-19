import { BadRequestException, StreamableFile } from '@nestjs/common';
import { CvAgentController } from './cv-agent.controller';
import { CvAgentLegacyMemoryImportService } from './cv-agent-legacy-memory-import.service';
import { CvAgentService } from './cv-agent.service';

describe('CvAgentController additional coverage', () => {
  const user = { userId: '507f1f77bcf86cd799439011' };
  const service = {
    sourceStatus: jest.fn(),
    syncSources: jest.fn(),
    downloadTex: jest.fn()
  };
  const legacyMemory = { import: jest.fn() };

  beforeEach(() => jest.clearAllMocks());

  it('delegates source status and synchronization routes', async () => {
    const status = { total: 3, counts: { profile: 1 } };
    service.sourceStatus.mockResolvedValue(status);
    service.syncSources.mockResolvedValue(status);
    const controller = new CvAgentController(
      service as unknown as CvAgentService,
      legacyMemory as unknown as CvAgentLegacyMemoryImportService
    );

    await expect(controller.sourceStatus(user)).resolves.toEqual(status);
    await expect(controller.syncSources(user)).resolves.toEqual(status);
    expect(service.sourceStatus).toHaveBeenCalledWith(user.userId);
    expect(service.syncSources).toHaveBeenCalledWith(user.userId);
  });

  it('rejects memory import when the optional importer is unavailable', () => {
    const controller = new CvAgentController(service as unknown as CvAgentService);

    expect(() => controller.importMemory(user)).toThrow(BadRequestException);
  });

  it('rejects a missing or invalid JSON memory file', () => {
    const controller = new CvAgentController(
      service as unknown as CvAgentService,
      legacyMemory as unknown as CvAgentLegacyMemoryImportService
    );

    expect(() => controller.importMemory(user)).toThrow(BadRequestException);
    expect(() => controller.importMemory(user, { buffer: Buffer.from('{invalid') } as Express.Multer.File)).toThrow(
      BadRequestException
    );
    expect(legacyMemory.import).not.toHaveBeenCalled();
  });

  it('imports a valid JSON memory file for the authenticated owner', async () => {
    const result = { imported: 4 };
    legacyMemory.import.mockResolvedValue(result);
    const controller = new CvAgentController(
      service as unknown as CvAgentService,
      legacyMemory as unknown as CvAgentLegacyMemoryImportService
    );
    const file = { buffer: Buffer.from(JSON.stringify({ profile: { identity: { fullName: 'Guillaume' } } })) } as Express.Multer.File;

    await expect(controller.importMemory(user, file)).resolves.toEqual(result);
    expect(legacyMemory.import).toHaveBeenCalledWith(user.userId, {
      profile: { identity: { fullName: 'Guillaume' } }
    });
  });

  it('returns CV and letter TeX streams', async () => {
    service.downloadTex
      .mockResolvedValueOnce({ buffer: Buffer.from('cv tex'), filename: 'cv.tex' })
      .mockResolvedValueOnce({ buffer: Buffer.from('letter tex'), filename: 'letter.tex' });
    const controller = new CvAgentController(
      service as unknown as CvAgentService,
      legacyMemory as unknown as CvAgentLegacyMemoryImportService
    );

    await expect(controller.downloadCvTex(user, 'application')).resolves.toBeInstanceOf(StreamableFile);
    await expect(controller.downloadLetterTex(user, 'application')).resolves.toBeInstanceOf(StreamableFile);
    expect(service.downloadTex).toHaveBeenNthCalledWith(1, user.userId, 'application', 'cv');
    expect(service.downloadTex).toHaveBeenNthCalledWith(2, user.userId, 'application', 'letter');
  });
});
