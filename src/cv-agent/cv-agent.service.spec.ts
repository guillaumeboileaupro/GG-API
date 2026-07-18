import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Model } from 'mongoose';
import { CvService } from '../cv/cv.service';
import { CvAgentGeneratorService, CvAgentGeneration } from './cv-agent-generator.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentService } from './cv-agent.service';
import { CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

const userId = '507f1f77bcf86cd799439011';
const applicationId = '507f1f77bcf86cd799439012';

function applicationDocument(overrides: Record<string, unknown> = {}) {
  return {
    id: applicationId,
    company: 'Éxample SAS',
    role: 'Ingénieur logiciel',
    offerUrl: '',
    offerText: 'Offre complète',
    language: 'fr',
    status: 'generated',
    engine: 'llm',
    model: 'test-model',
    analysis: { keywords: [], requiredSkills: [], strengths: [], gaps: [], recommendations: [] },
    targetedCv: { title: 'Titre', summary: 'Résumé', skills: [], experiences: [] },
    coverLetter: 'Lettre',
    cvTex: '\\documentclass{altacv}\\begin{document}CV\\end{document}',
    letterTex: '\\documentclass{letter}\\begin{document}Lettre\\end{document}',
    templateName: 'AltaCV',
    notes: '',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    save: jest.fn().mockResolvedValue(undefined),
    deleteOne: jest.fn().mockResolvedValue(undefined),
    ...overrides
  } as unknown as CvApplicationDocument;
}

function sessionDocument(overrides: Record<string, unknown> = {}) {
  return {
    messages: [],
    pendingPublicProfile: null,
    pendingPublicProfileSummary: '',
    markModified: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
    ...overrides
  } as unknown as CvAgentSessionDocument;
}

function generation(): CvAgentGeneration {
  return {
    engine: 'llm',
    model: 'test-model',
    analysis: {
      keywords: ['typescript'],
      requiredSkills: ['TypeScript'],
      strengths: ['TypeScript'],
      gaps: [],
      recommendations: ['Rester factuel']
    },
    targetedCv: {
      title: 'Ingénieur logiciel',
      summary: 'Résumé',
      skills: ['TypeScript'],
      experiences: []
    },
    coverLetter: 'Lettre',
    cvTex: '\\documentclass{altacv}\\begin{document}CV\\end{document}',
    letterTex: '\\documentclass{letter}\\begin{document}Lettre\\end{document}',
    templateName: 'AltaCV'
  };
}

describe('CvAgentService', () => {
  let applications: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
  };
  let sessions: {
    findOne: jest.Mock;
    create: jest.Mock;
  };
  let cvService: {
    getHelperProfile: jest.Mock;
    saveHelperProfile: jest.Mock;
  };
  let generator: {
    chat: jest.Mock;
    generate: jest.Mock;
    proposePublicProfile: jest.Mock;
  };
  let latex: { compile: jest.Mock };
  let session: CvAgentSessionDocument;
  let application: CvApplicationDocument;
  let service: CvAgentService;

  beforeEach(() => {
    session = sessionDocument();
    application = applicationDocument();
    applications = {
      find: jest.fn().mockReturnValue({ sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([application]) }) }),
      findOne: jest.fn().mockResolvedValue(application),
      create: jest.fn().mockResolvedValue(application)
    };
    sessions = {
      findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(session) }),
      create: jest.fn().mockResolvedValue(session)
    };
    cvService = {
      getHelperProfile: jest.fn().mockResolvedValue({ profile: { identity: { fullName: 'Guillaume' } } }),
      saveHelperProfile: jest.fn().mockResolvedValue({ profile: { identity: { fullName: 'Guillaume' } } })
    };
    generator = {
      chat: jest.fn().mockResolvedValue({ answer: 'Réponse', model: 'test-model' }),
      generate: jest.fn().mockResolvedValue(generation()),
      proposePublicProfile: jest.fn().mockResolvedValue({
        summary: 'Résumé actualisé',
        profile: { identity: { fullName: 'Guillaume', title: 'Nouveau titre' } }
      })
    };
    latex = { compile: jest.fn().mockResolvedValue(Buffer.from('%PDF')) };
    service = new CvAgentService(
      applications as unknown as Model<CvApplicationDocument>,
      sessions as unknown as Model<CvAgentSessionDocument>,
      cvService as unknown as CvService,
      generator as unknown as CvAgentGeneratorService,
      latex as unknown as CvAgentLatexService
    );
  });

  it('lists and gets owned applications with serialized defaults', async () => {
    const missingValues = applicationDocument({
      offerUrl: undefined,
      model: undefined,
      templateName: undefined,
      notes: undefined,
      cvTex: '',
      letterTex: '',
      createdAt: undefined,
      updatedAt: undefined
    });
    applications.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([application, missingValues]) })
    });

    const listed = await service.list(userId);
    const found = await service.get(userId, applicationId);

    expect(listed).toHaveLength(2);
    expect(listed[1]).toEqual(expect.objectContaining({
      offerUrl: '',
      model: '',
      templateName: 'AltaCV',
      notes: '',
      cvDownloadReady: false,
      letterDownloadReady: false,
      createdAt: '',
      updatedAt: ''
    }));
    expect(found.id).toBe(applicationId);
  });

  it('returns an existing session and creates a missing session', async () => {
    await expect(service.getSession(userId)).resolves.toEqual({
      messages: [],
      pendingPublicProfileSummary: '',
      pendingPublicProfile: null
    });

    sessions.findOne.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(null) });
    await service.getSession(userId);
    expect(sessions.create).toHaveBeenCalledWith(expect.objectContaining({ messages: [] }));
  });

  it('stores a chat exchange and keeps only the latest 100 messages', async () => {
    session.messages = Array.from({ length: 100 }, (_value, index) => ({
      role: index % 2 ? 'assistant' : 'user',
      content: `message-${index}`,
      createdAt: '2026-01-01T00:00:00.000Z'
    }));

    const result = await service.chat(userId, { message: '  Nouvelle information  ' });

    expect(generator.chat).toHaveBeenCalledWith(expect.objectContaining({
      profile: { identity: { fullName: 'Guillaume' } },
      messages: expect.arrayContaining([expect.objectContaining({ content: 'Nouvelle information', role: 'user' })])
    }));
    expect(session.messages).toHaveLength(100);
    expect(session.messages[99]).toEqual(expect.objectContaining({ role: 'assistant', content: 'Réponse' }));
    expect(session.markModified).toHaveBeenCalledWith('messages');
    expect(session.save).toHaveBeenCalled();
    expect(result.messages).toHaveLength(100);
  });

  it('uses an empty profile and empty message list when helper data is invalid', async () => {
    cvService.getHelperProfile.mockResolvedValue(null);
    session.messages = undefined as unknown as typeof session.messages;

    await service.chat(userId, { message: 'Information' });

    expect(generator.chat).toHaveBeenCalledWith(expect.objectContaining({ profile: {}, messages: expect.any(Array) }));
  });

  it('clears messages and pending public profile data', async () => {
    session.messages = [{ role: 'user', content: 'x', createdAt: '2026-01-01' }];
    session.pendingPublicProfile = { identity: {} };
    session.pendingPublicProfileSummary = 'Résumé';

    const result = await service.clearSession(userId);

    expect(result).toEqual({ messages: [], pendingPublicProfileSummary: '', pendingPublicProfile: null });
    expect(session.markModified).toHaveBeenCalledWith('messages');
    expect(session.markModified).toHaveBeenCalledWith('pendingPublicProfile');
  });

  it('generates and persists a complete application with defaults', async () => {
    const result = await service.generate(userId, {
      company: ' Example ',
      role: ' Engineer ',
      offerText: ' Offre complète contenant assez de caractères pour générer une candidature réellement ciblée. '
    });

    expect(generator.generate).toHaveBeenCalledWith(expect.objectContaining({
      company: 'Example',
      role: 'Engineer',
      language: 'fr',
      messages: []
    }));
    expect(applications.create).toHaveBeenCalledWith(expect.objectContaining({
      company: 'Example',
      role: 'Engineer',
      offerUrl: '',
      language: 'fr',
      cvTex: generation().cvTex,
      letterTex: generation().letterTex
    }));
    expect(result.id).toBe(applicationId);
  });

  it('trims an optional offer URL and explicit language', async () => {
    await service.generate(userId, {
      company: 'Example',
      role: 'Engineer',
      offerUrl: ' https://example.test/job ',
      offerText: 'Une offre complète contenant assez de caractères pour générer une candidature réellement ciblée.',
      language: ' en '
    });

    expect(applications.create).toHaveBeenCalledWith(expect.objectContaining({
      offerUrl: 'https://example.test/job',
      language: 'en'
    }));
  });

  it('downloads CV and letter PDFs with safe file names', async () => {
    const cv = await service.download(userId, applicationId, 'cv');
    const letter = await service.download(userId, applicationId, 'letter');

    expect(latex.compile).toHaveBeenNthCalledWith(1, application.cvTex, 'cv');
    expect(latex.compile).toHaveBeenNthCalledWith(2, application.letterTex, 'letter');
    expect(cv.filename).toBe('example-sas-ingenieur-logiciel-CV.pdf');
    expect(letter.filename).toBe('example-sas-ingenieur-logiciel-lettre.pdf');
  });

  it('uses the document fallback slug and refuses a missing generated document', async () => {
    application.company = '---';
    application.role = '***';
    application.cvTex = '';

    await expect(service.download(userId, applicationId, 'cv')).rejects.toBeInstanceOf(BadRequestException);

    application.cvTex = generation().cvTex;
    const result = await service.download(userId, applicationId, 'cv');
    expect(result.filename).toBe('document-document-CV.pdf');
  });

  it('requires conversation or an instruction before proposing a public update', async () => {
    await expect(service.proposePublicProfile(userId, {})).rejects.toMatchObject({
      message: 'cv_agent_public_profile_context_required'
    });
  });

  it('prepares a public profile proposal from trimmed instructions', async () => {
    const result = await service.proposePublicProfile(userId, { instruction: '  Actualise le titre  ' });

    expect(generator.proposePublicProfile).toHaveBeenCalledWith(expect.objectContaining({
      instruction: 'Actualise le titre',
      profile: { identity: { fullName: 'Guillaume' } }
    }));
    expect(session.pendingPublicProfile).toEqual({ identity: { fullName: 'Guillaume', title: 'Nouveau titre' } });
    expect(result.pendingPublicProfileSummary).toBe('Résumé actualisé');
  });

  it('uses the conversation when the public update instruction is absent', async () => {
    session.messages = [{ role: 'user', content: 'Nouveau poste', createdAt: '2026-01-01' }];
    await service.proposePublicProfile(userId, {});
    expect(generator.proposePublicProfile).toHaveBeenCalledWith(expect.objectContaining({ instruction: '' }));
  });

  it('applies a pending public profile and clears the proposal', async () => {
    session.pendingPublicProfile = { identity: { title: 'Nouveau titre' } };
    session.pendingPublicProfileSummary = 'Résumé';

    const result = await service.applyPublicProfile(userId);

    expect(cvService.saveHelperProfile).toHaveBeenCalledWith(userId, { identity: { title: 'Nouveau titre' } });
    expect(result.ok).toBe(true);
    expect(session.pendingPublicProfile).toBeNull();
    expect(session.pendingPublicProfileSummary).toBe('');
  });

  it.each([null, {}])('refuses an absent or empty public proposal', async (profile) => {
    session.pendingPublicProfile = profile;
    await expect(service.applyPublicProfile(userId)).rejects.toMatchObject({
      message: 'cv_agent_public_profile_proposal_missing'
    });
  });

  it('updates status and trimmed notes, and supports an empty patch', async () => {
    const updated = await service.update(userId, applicationId, { status: 'reviewed', notes: '  Relue  ' });
    expect(application.status).toBe('reviewed');
    expect(application.notes).toBe('Relue');
    expect(application.save).toHaveBeenCalled();
    expect(updated.status).toBe('reviewed');

    await service.update(userId, applicationId, {});
    expect(application.save).toHaveBeenCalledTimes(2);
  });

  it('removes an owned application', async () => {
    await expect(service.remove(userId, applicationId)).resolves.toEqual({ ok: true });
    expect(application.deleteOne).toHaveBeenCalled();
  });

  it('rejects invalid user and application identifiers or a missing document', async () => {
    await expect(service.list('invalid')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.get(userId, 'invalid')).rejects.toMatchObject({ message: 'cv_application_not_found' });

    applications.findOne.mockResolvedValueOnce(null);
    await expect(service.get(userId, applicationId)).rejects.toMatchObject({ message: 'cv_application_not_found' });
  });

  it('extracts only object-shaped helper profiles', async () => {
    for (const value of [[], { profile: [] }, { profile: 'invalid' }]) {
      cvService.getHelperProfile.mockResolvedValueOnce(value);
      await service.generate(userId, {
        company: 'Example',
        role: 'Engineer',
        offerText: 'Une offre complète contenant assez de caractères pour générer une candidature réellement ciblée.'
      });
    }

    expect(generator.generate).toHaveBeenNthCalledWith(1, expect.objectContaining({ profile: {} }));
    expect(generator.generate).toHaveBeenNthCalledWith(2, expect.objectContaining({ profile: {} }));
    expect(generator.generate).toHaveBeenNthCalledWith(3, expect.objectContaining({ profile: {} }));
  });
});
