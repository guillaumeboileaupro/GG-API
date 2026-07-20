import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Model } from 'mongoose';
import { CvService } from '../cv/cv.service';
import { CvAgentDraft, CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentEditorialGuardService } from './cv-agent-editorial-guard.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvAgentService } from './cv-agent.service';
import { CvAgentSourceService } from './cv-agent-source.service';
import { CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

const userId = '507f1f77bcf86cd799439011';
const applicationId = '507f1f77bcf86cd799439012';

const analysis = {
  keywords: ['python'],
  requiredSkills: ['radar'],
  strengths: ['Traitement du signal'],
  gaps: ['Radar métier'],
  recommendations: ['Positionnement logiciel scientifique']
};

const targetedCv = {
  title: 'Signal engineer',
  summary: 'Résumé ciblé',
  skills: ['Python'],
  experiences: [{ company: 'CNES', role: 'Ingénieur', bullets: ['A'] }]
};

const draft: CvAgentDraft = {
  cv: {
    tagline: 'Signal engineer',
    profileSummary: 'Résumé ciblé',
    profilePositioning: 'Positionnement',
    profileBullets: ['A', 'B', 'C', 'D'],
    targetRoleFit: ['A', 'B', 'C', 'D'],
    experiences: [{ sourceId: 'experience-1', context: 'Contexte', objective: 'Objectif', bullets: ['A', 'B', 'C', 'D'] }],
    projects: [
      { sourceId: 'experience-1', title: 'Projet A', description: 'Description A', role: 'Rôle A', skills: 'Python' },
      { sourceId: 'experience-1', title: 'Projet B', description: 'Description B', role: 'Rôle B', skills: 'Signal' }
    ],
    skillGroups: [1, 2, 3, 4, 5].map((index) => ({ title: `Groupe ${index}`, skills: ['A', 'B', 'C', 'D', 'E'] }))
  },
  coverLetterBody: 'Lettre ciblée'
};

function applicationDocument(overrides: Partial<CvApplicationDocument> = {}): CvApplicationDocument {
  return {
    id: applicationId,
    agentRunId: 'run-1',
    company: 'Example',
    role: 'Engineer',
    offerUrl: '',
    offerText: 'Offre complète',
    cvLang: 'fr',
    letterLang: 'fr',
    includeLetter: true,
    selector: 'gemini:gemini-3.5-flash',
    variant: 'auto',
    status: 'draft',
    llmModel: 'gemini:gemini-3.5-flash',
    analysis,
    targetedCv,
    questions: [{ source: 'llm', questionId: 1, question: 'Question', rationale: 'Raison' }],
    coverLetter: '',
    cvTex: '',
    letterTex: '',
    templateName: 'AltaCV',
    cvDownloadReady: false,
    letterDownloadReady: false,
    cvCompileStatus: { status: 'pending' },
    letterCompileStatus: { status: 'pending' },
    agentSnapshot: { answers: [], draft: null },
    notes: '',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    save: jest.fn().mockResolvedValue(undefined),
    deleteOne: jest.fn().mockResolvedValue(undefined),
    markModified: jest.fn(),
    ...overrides
  } as unknown as CvApplicationDocument;
}

function sessionDocument(overrides: Partial<CvAgentSessionDocument> = {}): CvAgentSessionDocument {
  return {
    messages: [],
    pendingPublicProfile: null,
    pendingPublicProfileSummary: '',
    save: jest.fn().mockResolvedValue(undefined),
    markModified: jest.fn(),
    ...overrides
  } as unknown as CvAgentSessionDocument;
}

describe('CvAgentService', () => {
  let application: CvApplicationDocument;
  let session: CvAgentSessionDocument;
  let applications: { find: jest.Mock; findOne: jest.Mock; create: jest.Mock };
  let sessions: { findOne: jest.Mock; create: jest.Mock };
  let cvService: { getHelperProfile: jest.Mock; saveHelperProfile: jest.Mock };
  let generator: {
    models: jest.Mock;
    chat: jest.Mock;
    analyze: jest.Mock;
    generate: jest.Mock;
    proposePublicProfile: jest.Mock;
  };
  let renderer: { renderCv: jest.Mock; renderLetter: jest.Mock };
  let latex: { compile: jest.Mock };
  let service: CvAgentService;

  beforeEach(() => {
    application = applicationDocument();
    session = sessionDocument();
    applications = {
      find: jest.fn().mockReturnValue({ sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([application]) }) }),
      findOne: jest.fn().mockResolvedValue(application),
      create: jest.fn().mockImplementation(async (value) => applicationDocument({ ...value, id: applicationId }))
    };
    sessions = {
      findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(session) }),
      create: jest.fn().mockResolvedValue(session)
    };
    cvService = {
      getHelperProfile: jest.fn().mockResolvedValue({ profile: { identity: { fullName: 'Guillaume' }, experience: [] } }),
      saveHelperProfile: jest.fn().mockResolvedValue({ ok: true })
    };
    generator = {
      models: jest.fn().mockReturnValue({ active_selector: 'gemini:model', options: [] }),
      chat: jest.fn().mockResolvedValue({ answer: 'Réponse', selector: 'gemini:model' }),
      analyze: jest.fn().mockResolvedValue({
        selector: 'gemini:model',
        analysis,
        targetedCv,
        questions: [{ source: 'llm', questionId: 1, question: 'Question', rationale: 'Raison' }]
      }),
      generate: jest.fn().mockResolvedValue({ selector: 'gemini:model', analysis, targetedCv, questions: [], draft }),
      proposePublicProfile: jest.fn().mockResolvedValue({
        selector: 'gemini:model',
        summary: 'Résumé',
        profile: { identity: { fullName: 'Guillaume', title: 'Nouveau' } }
      })
    };
    renderer = {
      renderCv: jest.fn().mockReturnValue('\\documentclass{altacv}\\begin{document}CV\\end{document}'),
      renderLetter: jest.fn().mockReturnValue('\\documentclass{altacv}\\begin{document}Lettre\\end{document}')
    };
    latex = { compile: jest.fn().mockResolvedValue(Buffer.from('pdf')) };
    service = new CvAgentService(
      applications as unknown as Model<CvApplicationDocument>,
      sessions as unknown as Model<CvAgentSessionDocument>,
      cvService as unknown as CvService,
      generator as unknown as CvAgentGeneratorService,
      renderer as unknown as CvAgentRendererService,
      latex as unknown as CvAgentLatexService
    );
  });

  it('delegates the model registry and lists owned applications', async () => {
    expect(service.models()).toEqual({ active_selector: 'gemini:model', options: [] });
    await expect(service.list(userId)).resolves.toEqual([expect.objectContaining({ id: applicationId, engine: 'typescript' })]);
    await expect(service.get(userId, applicationId)).resolves.toEqual(expect.objectContaining({ id: applicationId }));
  });

  it('loads, persists and clears the local Mongo conversation', async () => {
    await expect(service.getSession(userId)).resolves.toEqual(expect.objectContaining({ messages: [] }));
    const chatted = await service.chat(userId, { message: '  Bonjour  ', selector: 'gemini:model' });
    expect(generator.chat).toHaveBeenCalledWith(expect.objectContaining({
      selector: 'gemini:model',
      messages: [expect.objectContaining({ role: 'user', content: 'Bonjour' })]
    }));
    expect(chatted.messages.map((message) => message.content)).toEqual(['Bonjour', 'Réponse']);
    expect(session.save).toHaveBeenCalled();

    const cleared = await service.clearSession(userId);
    expect(cleared.messages).toEqual([]);
    expect(session.pendingPublicProfile).toBeNull();
    expect(session.markModified).toHaveBeenCalledWith('messages');
  });

  it('does not persist a user message when the provider fails', async () => {
    generator.chat.mockRejectedValueOnce(new Error('provider'));
    await expect(service.chat(userId, { message: 'Bonjour' })).rejects.toThrow('provider');
    expect(session.save).not.toHaveBeenCalled();
  });

  it('analyzes an offer and creates a draft tracking record', async () => {
    const result = await service.analyze(userId, {
      company: ' Example ',
      role: ' Engineer ',
      offerText: ` ${'x'.repeat(60)} `,
      selector: 'gemini:model',
      variant: 'targeted',
      cvLang: 'en',
      includeLetter: false,
      letterLang: 'fr'
    });
    expect(generator.analyze).toHaveBeenCalledWith(expect.objectContaining({
      company: 'Example',
      role: 'Engineer',
      offerText: 'x'.repeat(60),
      answers: [],
      selector: 'gemini:model'
    }));
    expect(applications.create).toHaveBeenCalledWith(expect.objectContaining({
      company: 'Example',
      role: 'Engineer',
      cvLang: 'en',
      includeLetter: false,
      variant: 'targeted',
      status: 'draft',
      cvTex: ''
    }));
    expect(result.questions).toHaveLength(1);
  });

  it('merges answers, recalculates analysis and invalidates generated documents', async () => {
    application.agentSnapshot = {
      answers: [{ questionId: 1, question: 'Question', answer: 'Ancienne réponse' }],
      draft
    };
    application.cvTex = 'old';
    application.letterTex = 'old';
    await service.answer(userId, applicationId, {
      selector: 'groq:model',
      answers: [
        { questionId: 1, question: 'Question', answer: ' Nouvelle réponse ' },
        { question: 'Autre', answer: ' Oui ' }
      ]
    });
    expect(generator.analyze).toHaveBeenCalledWith(expect.objectContaining({
      selector: 'groq:model',
      answers: [
        { questionId: 1, question: 'Question', answer: 'Nouvelle réponse' },
        { questionId: undefined, question: 'Autre', answer: 'Oui' }
      ]
    }));
    expect(application.cvTex).toBe('');
    expect(application.letterTex).toBe('');
    expect(application.status).toBe('draft');
  });

  it('generates TypeScript-rendered CV and letter after the explicit action', async () => {
    const result = await service.generate(userId, applicationId, {
      selector: 'gemini:model',
      cvLang: 'en',
      includeLetter: true,
      letterLang: 'fr'
    });
    expect(generator.generate).toHaveBeenCalledWith(expect.objectContaining({
      selector: 'gemini:model',
      cvLang: 'en',
      includeLetter: true,
      letterLang: 'fr'
    }));
    expect(renderer.renderCv).toHaveBeenCalled();
    expect(renderer.renderLetter).toHaveBeenCalledWith(expect.any(Object), 'Example', 'Engineer', 'Lettre ciblée', 'fr');
    expect(latex.compile).toHaveBeenCalledWith('\\documentclass{altacv}\\begin{document}CV\\end{document}', 'cv', []);
    expect(latex.compile).toHaveBeenCalledWith('\\documentclass{altacv}\\begin{document}Lettre\\end{document}', 'letter', []);
    expect(application.status).toBe('generated');
    expect(application.cvCompileStatus).toEqual(expect.objectContaining({ status: 'compiled', bytes: 3, engine: 'latexmk' }));
    expect(application.letterCompileStatus).toEqual(expect.objectContaining({ status: 'compiled', bytes: 3, engine: 'latexmk' }));
    expect(result).toEqual(expect.objectContaining({
      engine: 'typescript',
      cvDownloadReady: true,
      letterDownloadReady: true,
      coverLetter: 'Lettre ciblée'
    }));
  });

  it('passes the imported AltaCV main template to the renderer during generation', async () => {
    const supportFiles = [
      { path: 'sample.tex', content: '\\documentclass{altacv}\\begin{document}\\end{document}' },
      { path: 'altacv.cls', content: 'class content' },
      { path: 'moi.jpeg', content: 'abcd', encoding: 'base64' as const }
    ];
    service = new CvAgentService(
      applications as unknown as Model<CvApplicationDocument>,
      sessions as unknown as Model<CvAgentSessionDocument>,
      cvService as unknown as CvService,
      generator as unknown as CvAgentGeneratorService,
      renderer as unknown as CvAgentRendererService,
      latex as unknown as CvAgentLatexService,
      undefined,
      {
        status: jest.fn().mockResolvedValue({ total: 3, counts: { template: 3 } }),
        promptSources: jest.fn().mockResolvedValue([]),
        latexSupportFiles: jest.fn().mockResolvedValue(supportFiles)
      } as never
    );

    await service.generate(userId, applicationId, {});

    expect(renderer.renderCv).toHaveBeenCalledWith(expect.any(Object), draft, supportFiles[0].content);
    expect(latex.compile).toHaveBeenCalledWith('\\documentclass{altacv}\\begin{document}CV\\end{document}', 'cv', supportFiles);
  });

  it('rejects generation when the historical CV corpus cannot provide enough references', async () => {
    service = new CvAgentService(
      applications as unknown as Model<CvApplicationDocument>,
      sessions as unknown as Model<CvAgentSessionDocument>,
      cvService as unknown as CvService,
      generator as unknown as CvAgentGeneratorService,
      renderer as unknown as CvAgentRendererService,
      latex as unknown as CvAgentLatexService,
      {
        get: jest.fn().mockResolvedValue({ version: 'test', profile: {}, criteria: {}, memory: {}, workflow: {}, historicalReferences: [] }),
        summary: jest.fn().mockResolvedValue({ version: 'test', facts: 0, competencies: 0, historicalReferences: 0 })
      } as unknown as CvAgentKnowledgeService,
      {
        status: jest.fn().mockResolvedValue({ total: 2, counts: { historical_cv: 2 } }),
        promptSources: jest.fn().mockResolvedValue([]),
        selectHistoricalReferences: jest.fn().mockResolvedValue([]),
        latexSupportFiles: jest.fn().mockResolvedValue([])
      } as unknown as CvAgentSourceService,
      new CvAgentEditorialGuardService()
    );

    let error: unknown;
    try {
      await service.generate(userId, applicationId, {});
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error).toMatchObject({ message: 'cv_agent_historical_references_missing' });
    expect(renderer.renderCv).not.toHaveBeenCalled();
    expect(latex.compile).not.toHaveBeenCalled();
    expect(application.save).not.toHaveBeenCalled();
  });

  it('revises from the previous structured draft and can omit the letter', async () => {
    application.agentSnapshot = { answers: [], draft };
    const result = await service.revise(userId, applicationId, {
      instruction: '  Insiste sur le signal  ',
      includeLetter: false
    });
    expect(generator.generate).toHaveBeenCalledWith(expect.objectContaining({
      revisionInstruction: 'Insiste sur le signal',
      previousDraft: draft,
      includeLetter: false
    }));
    expect(renderer.renderLetter).not.toHaveBeenCalled();
    expect(result.letterDownloadReady).toBe(false);
  });

  it('compiles stored renderer output on download', async () => {
    application.cvTex = '\\documentclass{altacv}\\begin{document}CV\\end{document}';
    application.letterTex = '\\documentclass{altacv}\\begin{document}Letter\\end{document}';
    await expect(service.download(userId, applicationId, 'cv')).resolves.toEqual({
      buffer: Buffer.from('pdf'),
      filename: 'example-engineer-CV.pdf'
    });
    await expect(service.download(userId, applicationId, 'letter')).resolves.toEqual({
      buffer: Buffer.from('pdf'),
      filename: 'example-engineer-lettre.pdf'
    });
    expect(latex.compile).toHaveBeenNthCalledWith(1, application.cvTex, 'cv', []);
    expect(latex.compile).toHaveBeenNthCalledWith(2, application.letterTex, 'letter', []);
  });

  it('passes imported LaTeX template support files to the compiler', async () => {
    const supportFiles = [{ path: 'altacv.cls', content: 'class content' }];
    service = new CvAgentService(
      applications as unknown as Model<CvApplicationDocument>,
      sessions as unknown as Model<CvAgentSessionDocument>,
      cvService as unknown as CvService,
      generator as unknown as CvAgentGeneratorService,
      renderer as unknown as CvAgentRendererService,
      latex as unknown as CvAgentLatexService,
      undefined,
      { latexSupportFiles: jest.fn().mockResolvedValue(supportFiles) } as never
    );
    application.cvTex = '\\documentclass{altacv}\\begin{document}CV\\end{document}';

    await service.download(userId, applicationId, 'cv');

    expect(latex.compile).toHaveBeenCalledWith(application.cvTex, 'cv', supportFiles);
  });

  it('rejects a download before generation', async () => {
    await expect(service.download(userId, applicationId, 'cv')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prepares and explicitly applies a public profile proposal', async () => {
    const proposed = await service.proposePublicProfile(userId, { instruction: ' Actualise ', selector: 'gemini:model' });
    expect(generator.proposePublicProfile).toHaveBeenCalledWith(expect.objectContaining({
      instruction: 'Actualise',
      selector: 'gemini:model'
    }));
    expect(proposed.pendingPublicProfileSummary).toBe('Résumé');

    session.pendingPublicProfile = { identity: { title: 'Nouveau' } };
    await expect(service.applyPublicProfile(userId)).resolves.toEqual({ ok: true, profile: { ok: true } });
    expect(cvService.saveHelperProfile).toHaveBeenCalledWith(userId, { identity: { title: 'Nouveau' } });
    expect(session.pendingPublicProfile).toBeNull();
  });

  it('requires context for a public proposal and a pending proposal for apply', async () => {
    await expect(service.proposePublicProfile(userId, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.applyPublicProfile(userId)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updates tracking metadata and removes records', async () => {
    application.cvTex = '\\documentclass{altacv}\\begin{document}CV\\end{document}';
    application.letterTex = '\\documentclass{altacv}\\begin{document}Lettre\\end{document}';
    application.cvDownloadReady = true;
    application.letterDownloadReady = true;
    application.cvCompileStatus = { status: 'compiled', compiledAt: '2026-01-01T00:00:00.000Z', bytes: 10, engine: 'latexmk' };
    application.letterCompileStatus = { status: 'compiled', compiledAt: '2026-01-01T00:00:00.000Z', bytes: 10, engine: 'latexmk' };
    await service.update(userId, applicationId, { status: 'reviewed', notes: '  Relu  ' });
    expect(application.status).toBe('reviewed');
    expect(application.notes).toBe('Relu');
    await expect(service.remove(userId, applicationId)).resolves.toEqual({ ok: true });
    expect(application.deleteOne).toHaveBeenCalled();
  });

  it('blocks final validation before compiled documents are ready', async () => {
    application.cvTex = '';
    application.cvDownloadReady = false;

    await expect(service.update(userId, applicationId, { status: 'reviewed' })).rejects.toMatchObject({
      message: 'cv_agent_final_validation_requires_compiled_documents'
    });
    await expect(service.update(userId, applicationId, { status: 'sent' })).rejects.toMatchObject({
      message: 'cv_agent_final_validation_requires_compiled_documents'
    });
    await expect(service.update(userId, applicationId, { status: 'archived' })).resolves.toEqual(expect.objectContaining({ status: 'archived' }));
  });

  it('creates missing sessions and rejects invalid identifiers or missing records', async () => {
    sessions.findOne.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(null) });
    await service.getSession(userId);
    expect(sessions.create).toHaveBeenCalledWith(expect.objectContaining({ messages: [] }));

    await expect(service.list('invalid')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.get(userId, 'invalid')).rejects.toBeInstanceOf(NotFoundException);
    applications.findOne.mockResolvedValueOnce(null);
    await expect(service.get(userId, applicationId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('serializes legacy defaults and accepts a missing helper profile', async () => {
    cvService.getHelperProfile.mockResolvedValueOnce(null);
    await service.analyze(userId, { company: 'Example', role: 'Engineer', offerText: 'x'.repeat(60) });
    expect(generator.analyze).toHaveBeenCalledWith(expect.objectContaining({ profile: {} }));

    const legacy = applicationDocument({
      offerUrl: undefined,
      llmModel: undefined,
      questions: undefined,
      cvTex: undefined,
      letterTex: undefined,
      templateName: undefined,
      notes: undefined,
      createdAt: undefined,
      updatedAt: undefined
    });
    applications.find.mockReturnValue({ sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([legacy]) }) });
    const [result] = await service.list(userId);
    expect(result).toEqual(expect.objectContaining({
      offerUrl: '', model: '', questions: [], templateName: 'AltaCV', notes: '',
      cvDownloadReady: false, letterDownloadReady: false, createdAt: '', updatedAt: ''
    }));
  });
});
