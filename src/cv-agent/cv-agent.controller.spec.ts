import { StreamableFile } from '@nestjs/common';
import { CvAgentController } from './cv-agent.controller';
import { CvAgentService } from './cv-agent.service';

describe('CvAgentController', () => {
  const user = { userId: '507f1f77bcf86cd799439011' };
  const service = {
    models: jest.fn(),
    knowledgeSummary: jest.fn(),
    reimportKnowledge: jest.fn(),
    getSession: jest.fn(),
    chat: jest.fn(),
    clearSession: jest.fn(),
    proposePublicProfile: jest.fn(),
    applyPublicProfile: jest.fn(),
    list: jest.fn(),
    analyze: jest.fn(),
    answer: jest.fn(),
    generate: jest.fn(),
    revise: jest.fn(),
    download: jest.fn(),
    downloadSource: jest.fn(),
    get: jest.fn(),
    update: jest.fn(),
    remove: jest.fn()
  };
  const controller = new CvAgentController(service as unknown as CvAgentService);

  beforeEach(() => jest.clearAllMocks());

  it('delegates model, knowledge, session and chat routes', async () => {
    service.models.mockResolvedValue({ options: [] });
    service.knowledgeSummary.mockResolvedValue({ ownerOnly: true, historicalCvs: 20 });
    service.reimportKnowledge.mockResolvedValue({ ownerOnly: true, historicalCvs: 21 });
    service.getSession.mockResolvedValue({ messages: [] });
    service.chat.mockResolvedValue({ messages: [] });
    service.clearSession.mockResolvedValue({ messages: [] });

    await expect(controller.models()).resolves.toEqual({ options: [] });
    await expect(controller.knowledge(user)).resolves.toEqual({ ownerOnly: true, historicalCvs: 20 });
    await expect(controller.reimportKnowledge(user)).resolves.toEqual({ ownerOnly: true, historicalCvs: 21 });
    await expect(controller.getSession(user)).resolves.toEqual({ messages: [] });
    await expect(controller.chat(user, { message: 'Bonjour' })).resolves.toEqual({ messages: [] });
    await expect(controller.clearSession(user)).resolves.toEqual({ messages: [] });
    expect(service.knowledgeSummary).toHaveBeenCalledWith(user.userId);
    expect(service.reimportKnowledge).toHaveBeenCalledWith(user.userId);
  });

  it('delegates the staged application workflow', async () => {
    const application = { id: 'application' };
    service.analyze.mockResolvedValue(application);
    service.answer.mockResolvedValue(application);
    service.generate.mockResolvedValue(application);
    service.revise.mockResolvedValue(application);

    await expect(
      controller.analyze(user, {
        company: 'Example',
        role: 'Engineer',
        offerText: 'Une offre suffisamment longue pour analyser correctement le poste proposé.'
      })
    ).resolves.toEqual(application);
    await expect(
      controller.answer(user, 'application', {
        answers: [{ question: 'Connais-tu cet outil ?', answer: 'Oui.' }]
      })
    ).resolves.toEqual(application);
    await expect(controller.generate(user, 'application', {})).resolves.toEqual(application);
    await expect(
      controller.revise(user, 'application', { instruction: 'Insiste davantage sur le traitement du signal.' })
    ).resolves.toEqual(application);
  });

  it('delegates public profile and tracking routes', async () => {
    service.proposePublicProfile.mockResolvedValue({ pendingPublicProfile: {} });
    service.applyPublicProfile.mockResolvedValue({ ok: true });
    service.list.mockResolvedValue([]);
    service.get.mockResolvedValue({ id: 'application' });
    service.update.mockResolvedValue({ id: 'application', status: 'reviewed' });
    service.remove.mockResolvedValue({ ok: true });

    await expect(controller.proposePublicProfile(user, { instruction: 'Actualise' })).resolves.toEqual({
      pendingPublicProfile: {}
    });
    await expect(controller.applyPublicProfile(user)).resolves.toEqual({ ok: true });
    await expect(controller.list(user)).resolves.toEqual([]);
    await expect(controller.get(user, 'application')).resolves.toEqual({ id: 'application' });
    await expect(controller.update(user, 'application', { status: 'reviewed' })).resolves.toEqual({
      id: 'application',
      status: 'reviewed'
    });
    await expect(controller.remove(user, 'application')).resolves.toEqual({ ok: true });
  });

  it('returns PDF and TeX streams for CV and letter', async () => {
    service.download
      .mockResolvedValueOnce({ buffer: Buffer.from('cv'), filename: 'cv.pdf' })
      .mockResolvedValueOnce({ buffer: Buffer.from('letter'), filename: 'letter.pdf' });
    service.downloadSource
      .mockResolvedValueOnce({ buffer: Buffer.from('cv-source'), filename: 'cv.tex' })
      .mockResolvedValueOnce({ buffer: Buffer.from('letter-source'), filename: 'letter.tex' });

    await expect(controller.downloadCv(user, 'application')).resolves.toBeInstanceOf(StreamableFile);
    await expect(controller.downloadLetter(user, 'application')).resolves.toBeInstanceOf(StreamableFile);
    await expect(controller.downloadCvSource(user, 'application')).resolves.toBeInstanceOf(StreamableFile);
    await expect(controller.downloadLetterSource(user, 'application')).resolves.toBeInstanceOf(StreamableFile);
    expect(service.download).toHaveBeenNthCalledWith(1, user.userId, 'application', 'cv');
    expect(service.download).toHaveBeenNthCalledWith(2, user.userId, 'application', 'letter');
    expect(service.downloadSource).toHaveBeenNthCalledWith(1, user.userId, 'application', 'cv');
    expect(service.downloadSource).toHaveBeenNthCalledWith(2, user.userId, 'application', 'letter');
  });
});
