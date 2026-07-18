import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Model } from 'mongoose';
import { CvService } from '../cv/cv.service';
import { CvAgentClientService, CvAgentRemoteRun } from './cv-agent-client.service';
import { CvAgentService } from './cv-agent.service';
import { CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

const userId = '507f1f77bcf86cd799439011';
const applicationId = '507f1f77bcf86cd799439012';

function remoteRun(overrides: Partial<CvAgentRemoteRun> = {}): CvAgentRemoteRun {
  return {
    run_id: 'run-1',
    selector: 'gemini:gemini-3.5-flash',
    variant: 'auto',
    job: { company: 'Example', title: 'Engineer' },
    match: { matched_keywords: ['python'], missing_keywords: ['radar'] },
    brief: {
      verdict: 'Candidater avec un positionnement logiciel scientifique.',
      recommended_positioning: 'Mettre en avant le signal et le logiciel.',
      strengths: ['Python', 'Traitement du signal'],
      transferable_skills: ['R&D'],
      gaps: ['Radar métier'],
      blockers: []
    },
    questions: [
      {
        source: 'llm',
        question_id: null,
        question: 'As-tu travaillé sur du radar ?',
        rationale: 'Cette réponse change le positionnement.',
        requirement: 'radar'
      }
    ],
    draft: null,
    fact_check: null,
    writer_sources: [],
    documents: [],
    validated: false,
    ...overrides
  };
}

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
    analysis: { keywords: [], requiredSkills: [], strengths: [], gaps: [], recommendations: [] },
    targetedCv: { title: 'Engineer', summary: '', skills: [], experiences: [] },
    questions: [],
    coverLetter: '',
    templateName: 'AltaCV',
    cvDownloadReady: false,
    letterDownloadReady: false,
    agentSnapshot: {},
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
  let client: jest.Mocked<Pick<
    CvAgentClientService,
    | 'models'
    | 'session'
    | 'chat'
    | 'clearSession'
    | 'analyze'
    | 'answer'
    | 'generate'
    | 'revise'
    | 'download'
    | 'proposePublicProfile'
  >>;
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
      getHelperProfile: jest.fn().mockResolvedValue({ profile: { identity: { fullName: 'Guillaume' } } }),
      saveHelperProfile: jest.fn().mockResolvedValue({ ok: true })
    };
    client = {
      models: jest.fn().mockResolvedValue({ active_selector: 'gemini:model', options: [] }),
      session: jest.fn().mockResolvedValue({ messages: [] }),
      chat: jest.fn().mockResolvedValue({ messages: [{ role: 'assistant', content: 'Réponse', created_at: '2026' }], model: 'gemini:model' }),
      clearSession: jest.fn().mockResolvedValue({ messages: [] }),
      analyze: jest.fn().mockResolvedValue(remoteRun()),
      answer: jest.fn().mockResolvedValue(remoteRun()),
      generate: jest.fn().mockResolvedValue(remoteRun()),
      revise: jest.fn().mockResolvedValue(remoteRun()),
      download: jest.fn().mockResolvedValue(Buffer.from('pdf')),
      proposePublicProfile: jest.fn().mockResolvedValue({ summary: 'Résumé', profile: { identity: { title: 'Nouveau' } } })
    };
    service = new CvAgentService(
      applications as unknown as Model<CvApplicationDocument>,
      sessions as unknown as Model<CvAgentSessionDocument>,
      cvService as unknown as CvService,
      client as unknown as CvAgentClientService
    );
  });

  it('delegates the model registry', async () => {
    await expect(service.models()).resolves.toEqual({ active_selector: 'gemini:model', options: [] });
  });

  it('lists and gets owned tracked applications', async () => {
    await expect(service.list(userId)).resolves.toEqual([expect.objectContaining({ id: applicationId })]);
    await expect(service.get(userId, applicationId)).resolves.toEqual(expect.objectContaining({ id: applicationId }));
  });

  it('loads, sends and clears chat through the CV repository', async () => {
    const loaded = await service.getSession(userId);
    const chatted = await service.chat(userId, { message: '  Bonjour  ', selector: 'gemini:model', runId: 'run-1' });
    const cleared = await service.clearSession(userId);

    expect(loaded.messages).toEqual([]);
    expect(client.chat).toHaveBeenCalledWith('Bonjour', 'gemini:model', 'run-1');
    expect(chatted.messages[0]).toEqual({ role: 'assistant', content: 'Réponse', createdAt: '2026' });
    expect(cleared.messages).toEqual([]);
    expect(session.pendingPublicProfile).toBeNull();
    expect(session.markModified).toHaveBeenCalledWith('pendingPublicProfile');
  });

  it('creates the local tracking record after the real agent analysis', async () => {
    const result = await service.analyze(userId, {
      company: ' Fallback company ',
      role: ' Fallback role ',
      offerText: ` ${'x'.repeat(60)} `,
      selector: 'gemini:model',
      variant: 'auto',
      cvLang: 'en',
      includeLetter: false,
      letterLang: 'fr'
    });

    expect(client.analyze).toHaveBeenCalledWith({ offerText: 'x'.repeat(60), selector: 'gemini:model', variant: 'auto' });
    expect(applications.create).toHaveBeenCalledWith(expect.objectContaining({
      agentRunId: 'run-1',
      company: 'Example',
      role: 'Engineer',
      cvLang: 'en',
      includeLetter: false,
      status: 'draft'
    }));
    expect(result.analysis).toEqual(expect.objectContaining({
      keywords: ['python'],
      requiredSkills: ['radar'],
      strengths: ['Python', 'Traitement du signal'],
      gaps: ['Radar métier']
    }));
    expect(result.questions).toHaveLength(1);
  });

  it('uses form company and role when the parser keeps them unknown', async () => {
    client.analyze.mockResolvedValueOnce(remoteRun({ job: { company: 'unknown', title: '' } }));
    await service.analyze(userId, {
      company: 'Fallback company',
      role: 'Fallback role',
      offerText: 'x'.repeat(60)
    });
    expect(applications.create).toHaveBeenCalledWith(expect.objectContaining({
      company: 'Fallback company',
      role: 'Fallback role'
    }));
  });

  it('stores question answers and resets the tracking state', async () => {
    const result = await service.answer(userId, applicationId, {
      answers: [{ question: 'Question', answer: ' Réponse ', questionId: 4 }]
    });

    expect(client.answer).toHaveBeenCalledWith('run-1', {
      selector: 'gemini:gemini-3.5-flash',
      answers: [{ question: 'Question', answer: 'Réponse', questionId: 4 }]
    });
    expect(application.status).toBe('draft');
    expect(application.save).toHaveBeenCalled();
    expect(result.questions).toHaveLength(1);
  });

  it('generates CV and letter only through the validated CV pipeline', async () => {
    client.generate.mockResolvedValueOnce(remoteRun({
      validated: true,
      draft: {
        cv: {
          tagline: 'Signal engineer',
          profile_summary: 'Résumé ciblé',
          skill_groups: [{ title: 'Logiciel', skills: ['Python', 'TypeScript'] }],
          experiences: [{ source_id: 'cnes-2023-2025', display_title: 'Ingénieur', context: 'Contexte', objective: 'Objectif', bullets: ['A', 'B', 'C', 'D'] }]
        },
        cover_letter_body: 'Lettre ciblée'
      },
      documents: [
        { kind: 'cv', warnings: [], auto_fixes: [], download_ready: true },
        { kind: 'letter', warnings: [], auto_fixes: [], download_ready: true }
      ]
    }));

    const result = await service.generate(userId, applicationId, {
      selector: 'gemini:model',
      cvLang: 'en',
      includeLetter: true,
      letterLang: 'fr'
    });

    expect(client.generate).toHaveBeenCalledWith('run-1', {
      selector: 'gemini:model',
      cvLang: 'en',
      includeLetter: true,
      letterLang: 'fr'
    });
    expect(application.status).toBe('generated');
    expect(result.cvDownloadReady).toBe(true);
    expect(result.letterDownloadReady).toBe(true);
    expect(result.targetedCv).toEqual(expect.objectContaining({
      title: 'Signal engineer',
      summary: 'Résumé ciblé',
      skills: ['Python', 'TypeScript']
    }));
    expect(result.coverLetter).toBe('Lettre ciblée');
  });

  it('revises and recompiles an existing draft', async () => {
    client.revise.mockResolvedValueOnce(remoteRun({
      draft: { cv: { tagline: 'Revised', skill_groups: [], experiences: [] } },
      documents: [{ kind: 'cv', warnings: [], auto_fixes: [], download_ready: true }]
    }));
    const result = await service.revise(userId, applicationId, {
      instruction: '  Insiste sur le signal  ',
      includeLetter: false
    });

    expect(client.revise).toHaveBeenCalledWith('run-1', expect.objectContaining({
      instruction: 'Insiste sur le signal',
      includeLetter: false
    }));
    expect(result.targetedCv.title).toBe('Revised');
  });

  it('downloads only documents marked ready', async () => {
    application.cvDownloadReady = true;
    application.letterDownloadReady = true;

    await expect(service.download(userId, applicationId, 'cv')).resolves.toEqual({
      buffer: Buffer.from('pdf'),
      filename: 'example-engineer-CV.pdf'
    });
    await expect(service.download(userId, applicationId, 'letter')).resolves.toEqual({
      buffer: Buffer.from('pdf'),
      filename: 'example-engineer-lettre.pdf'
    });
    expect(client.download).toHaveBeenNthCalledWith(1, 'run-1', 'cv');
    expect(client.download).toHaveBeenNthCalledWith(2, 'run-1', 'letter');
  });

  it('rejects a download before the CV repository has compiled it', async () => {
    await expect(service.download(userId, applicationId, 'cv')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prepares and explicitly applies a public profile update', async () => {
    const proposal = await service.proposePublicProfile(userId, { instruction: ' Actualise ', selector: 'gemini:model' });
    expect(client.proposePublicProfile).toHaveBeenCalledWith({
      currentProfile: { identity: { fullName: 'Guillaume' } },
      instruction: 'Actualise',
      selector: 'gemini:model'
    });
    expect(proposal.pendingPublicProfileSummary).toBe('Résumé');

    session.pendingPublicProfile = { identity: { title: 'Nouveau' } };
    await expect(service.applyPublicProfile(userId)).resolves.toEqual({ ok: true, profile: { ok: true } });
    expect(cvService.saveHelperProfile).toHaveBeenCalledWith(userId, { identity: { title: 'Nouveau' } });
    expect(session.pendingPublicProfile).toBeNull();
  });

  it('refuses to apply a missing public proposal', async () => {
    await expect(service.applyPublicProfile(userId)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updates tracking metadata and removes records', async () => {
    await service.update(userId, applicationId, { status: 'reviewed', notes: '  Relu  ' });
    expect(application.status).toBe('reviewed');
    expect(application.notes).toBe('Relu');

    await expect(service.remove(userId, applicationId)).resolves.toEqual({ ok: true });
    expect(application.deleteOne).toHaveBeenCalled();
  });

  it('creates a Mongo session when none exists', async () => {
    sessions.findOne.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(null) });
    await service.getSession(userId);
    expect(sessions.create).toHaveBeenCalledWith(expect.objectContaining({ pendingPublicProfile: null }));
  });

  it('rejects invalid identifiers and missing owned applications', async () => {
    await expect(service.list('invalid')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.get(userId, 'invalid')).rejects.toBeInstanceOf(NotFoundException);
    applications.findOne.mockResolvedValueOnce(null);
    await expect(service.get(userId, applicationId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('extracts an empty public profile from invalid helper payloads', async () => {
    cvService.getHelperProfile.mockResolvedValueOnce({ profile: [] });
    await service.proposePublicProfile(userId, { instruction: 'Actualise' });
    expect(client.proposePublicProfile).toHaveBeenCalledWith(expect.objectContaining({ currentProfile: {} }));
  });

  it('serializes defaults from legacy tracking records', async () => {
    const legacy = applicationDocument({
      offerUrl: undefined,
      selector: '',
      variant: '',
      llmModel: undefined,
      questions: undefined,
      templateName: undefined,
      notes: undefined,
      createdAt: undefined,
      updatedAt: undefined
    });
    applications.find.mockReturnValue({ sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([legacy]) }) });
    const [result] = await service.list(userId);
    expect(result).toEqual(expect.objectContaining({
      offerUrl: '',
      model: '',
      questions: [],
      templateName: 'AltaCV',
      notes: '',
      createdAt: '',
      updatedAt: ''
    }));
  });
});
