import { StreamableFile } from '@nestjs/common';
import { CvAgentController } from './cv-agent.controller';
import { CvAgentService } from './cv-agent.service';

describe('CvAgentController', () => {
  const user = { userId: '507f1f77bcf86cd799439011' };
  const service = {
    getSession: jest.fn(),
    chat: jest.fn(),
    clearSession: jest.fn(),
    proposePublicProfile: jest.fn(),
    applyPublicProfile: jest.fn(),
    list: jest.fn(),
    generate: jest.fn(),
    download: jest.fn(),
    get: jest.fn(),
    update: jest.fn(),
    remove: jest.fn()
  };
  const controller = new CvAgentController(service as unknown as CvAgentService);

  beforeEach(() => jest.clearAllMocks());

  it('delegates session operations', async () => {
    service.getSession.mockResolvedValue({ messages: [] });
    service.chat.mockResolvedValue({ messages: [{ role: 'assistant' }] });
    service.clearSession.mockResolvedValue({ messages: [] });

    await expect(controller.getSession(user)).resolves.toEqual({ messages: [] });
    await expect(controller.chat(user, { message: 'Bonjour' })).resolves.toEqual({ messages: [{ role: 'assistant' }] });
    await expect(controller.clearSession(user)).resolves.toEqual({ messages: [] });

    expect(service.getSession).toHaveBeenCalledWith(user.userId);
    expect(service.chat).toHaveBeenCalledWith(user.userId, { message: 'Bonjour' });
    expect(service.clearSession).toHaveBeenCalledWith(user.userId);
  });

  it('delegates public profile proposal and application', async () => {
    service.proposePublicProfile.mockResolvedValue({ pendingPublicProfile: {} });
    service.applyPublicProfile.mockResolvedValue({ ok: true });

    await expect(controller.proposePublicProfile(user, { instruction: 'Actualise' })).resolves.toEqual({ pendingPublicProfile: {} });
    await expect(controller.applyPublicProfile(user)).resolves.toEqual({ ok: true });

    expect(service.proposePublicProfile).toHaveBeenCalledWith(user.userId, { instruction: 'Actualise' });
    expect(service.applyPublicProfile).toHaveBeenCalledWith(user.userId);
  });

  it('delegates application CRUD operations', async () => {
    const generated = { id: 'application' };
    service.list.mockResolvedValue([generated]);
    service.generate.mockResolvedValue(generated);
    service.get.mockResolvedValue(generated);
    service.update.mockResolvedValue({ ...generated, status: 'reviewed' });
    service.remove.mockResolvedValue({ ok: true });

    await expect(controller.list(user)).resolves.toEqual([generated]);
    await expect(
      controller.generate(user, {
        company: 'Example',
        role: 'Engineer',
        offerText: 'Une offre suffisamment longue pour être acceptée par le validateur et générer une candidature.'
      })
    ).resolves.toEqual(generated);
    await expect(controller.get(user, 'application')).resolves.toEqual(generated);
    await expect(controller.update(user, 'application', { status: 'reviewed' })).resolves.toEqual({
      ...generated,
      status: 'reviewed'
    });
    await expect(controller.remove(user, 'application')).resolves.toEqual({ ok: true });

    expect(service.list).toHaveBeenCalledWith(user.userId);
    expect(service.get).toHaveBeenCalledWith(user.userId, 'application');
    expect(service.update).toHaveBeenCalledWith(user.userId, 'application', { status: 'reviewed' });
    expect(service.remove).toHaveBeenCalledWith(user.userId, 'application');
  });

  it('returns downloadable CV and letter files', async () => {
    service.download
      .mockResolvedValueOnce({ buffer: Buffer.from('cv'), filename: 'cv.pdf' })
      .mockResolvedValueOnce({ buffer: Buffer.from('letter'), filename: 'letter.pdf' });

    const cv = await controller.downloadCv(user, 'application');
    const letter = await controller.downloadLetter(user, 'application');

    expect(cv).toBeInstanceOf(StreamableFile);
    expect(letter).toBeInstanceOf(StreamableFile);
    expect(service.download).toHaveBeenNthCalledWith(1, user.userId, 'application', 'cv');
    expect(service.download).toHaveBeenNthCalledWith(2, user.userId, 'application', 'letter');
  });
});
