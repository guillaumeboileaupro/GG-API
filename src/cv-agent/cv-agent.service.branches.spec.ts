import { BadRequestException } from '@nestjs/common';
import { Model } from 'mongoose';
import { CvService } from '../cv/cv.service';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentService } from './cv-agent.service';
import { CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

const userId = '507f1f77bcf86cd799439011';

function sessionWithoutMessages(): CvAgentSessionDocument {
  return {
    messages: undefined,
    pendingPublicProfile: null,
    pendingPublicProfileSummary: '',
    markModified: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined)
  } as unknown as CvAgentSessionDocument;
}

function applicationDocument(): CvApplicationDocument {
  return {
    id: '507f1f77bcf86cd799439012',
    company: 'Example',
    role: 'Engineer',
    offerUrl: '',
    offerText: 'Offre',
    language: 'fr',
    status: 'generated',
    engine: 'llm',
    model: 'model',
    analysis: { keywords: [], requiredSkills: [], strengths: [], gaps: [], recommendations: [] },
    targetedCv: { title: 'Engineer', summary: 'Résumé', skills: [], experiences: [] },
    coverLetter: 'Lettre',
    cvTex: '\\documentclass{altacv}\\begin{document}CV\\end{document}',
    letterTex: '\\documentclass{letter}\\begin{document}Lettre\\end{document}',
    templateName: 'AltaCV',
    notes: '',
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01')
  } as unknown as CvApplicationDocument;
}

function setup() {
  const session = sessionWithoutMessages();
  const application = applicationDocument();
  const applications = {
    find: jest.fn(),
    findOne: jest.fn().mockResolvedValue(application),
    create: jest.fn().mockResolvedValue(application)
  };
  const sessions = {
    findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(session) }),
    create: jest.fn()
  };
  const cvService = {
    getHelperProfile: jest.fn().mockResolvedValue({ profile: { identity: { fullName: 'Guillaume' } } }),
    saveHelperProfile: jest.fn()
  };
  const generator = {
    chat: jest.fn(),
    generate: jest.fn().mockResolvedValue({
      engine: 'llm',
      model: 'model',
      analysis: application.analysis,
      targetedCv: application.targetedCv,
      coverLetter: application.coverLetter,
      cvTex: application.cvTex,
      letterTex: application.letterTex,
      templateName: 'AltaCV'
    }),
    proposePublicProfile: jest.fn().mockResolvedValue({
      summary: 'Résumé',
      profile: { identity: { fullName: 'Guillaume' } }
    })
  };
  const latex = { compile: jest.fn() };
  const service = new CvAgentService(
    applications as unknown as Model<CvApplicationDocument>,
    sessions as unknown as Model<CvAgentSessionDocument>,
    cvService as unknown as CvService,
    generator as unknown as CvAgentGeneratorService,
    latex as unknown as CvAgentLatexService
  );
  return { service, generator };
}

describe('CvAgentService legacy session branches', () => {
  it('serializes a session without a messages array', async () => {
    const { service } = setup();
    await expect(service.getSession(userId)).resolves.toEqual({
      messages: [],
      pendingPublicProfileSummary: '',
      pendingPublicProfile: null
    });
  });

  it('generates an application with an empty message history', async () => {
    const { service, generator } = setup();

    await service.generate(userId, {
      company: 'Example',
      role: 'Engineer',
      offerText: 'Une offre complète contenant suffisamment de caractères pour générer une candidature ciblée.'
    });

    expect(generator.generate).toHaveBeenCalledWith(expect.objectContaining({ messages: [] }));
  });

  it('rejects a public proposal without instruction or legacy messages', async () => {
    const { service } = setup();
    await expect(service.proposePublicProfile(userId, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('proposes a public profile with an instruction and empty legacy history', async () => {
    const { service, generator } = setup();

    const result = await service.proposePublicProfile(userId, { instruction: 'Actualise le résumé' });

    expect(generator.proposePublicProfile).toHaveBeenCalledWith(expect.objectContaining({ messages: [] }));
    expect(result.messages).toEqual([]);
  });
});
