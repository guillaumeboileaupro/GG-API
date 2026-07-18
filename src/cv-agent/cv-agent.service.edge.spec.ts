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
    run_id: 'run-edge',
    selector: 'gemini:model',
    variant: 'auto',
    job: { company: 'Example', title: 'Engineer' },
    match: { matched_keywords: [], missing_keywords: [] },
    brief: {
      verdict: 'Candidater',
      recommended_positioning: 'Positionnement',
      strengths: [],
      transferable_skills: [],
      gaps: [],
      blockers: []
    },
    questions: [],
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
    agentRunId: 'run-edge',
    company: 'Example',
    role: 'Engineer',
    offerUrl: '',
    offerText: 'Offre',
    cvLang: 'en',
    letterLang: 'en',
    includeLetter: false,
    selector: 'stored-selector',
    variant: 'auto',
    status: 'draft',
    llmModel: 'stored-selector',
    analysis: { keywords: [], requiredSkills: [], strengths: [], gaps: [], recommendations: [] },
    targetedCv: { title: '', summary: '', skills: [], experiences: [] },
    questions: [],
    coverLetter: '',
    templateName: 'AltaCV',
    cvDownloadReady: false,
    letterDownloadReady: false,
    agentSnapshot: {},
    notes: '',
    save: jest.fn().mockResolvedValue(undefined),
    deleteOne: jest.fn().mockResolvedValue(undefined),
    markModified: jest.fn(),
    ...overrides
  } as unknown as CvApplicationDocument;
}

function sessionDocument(overrides: Partial<CvAgentSessionDocument> = {}): CvAgentSessionDocument {
  return {
    pendingPublicProfile: null,
    pendingPublicProfileSummary: '',
    save: jest.fn().mockResolvedValue(undefined),
    markModified: jest.fn(),
    ...overrides
  } as unknown as CvAgentSessionDocument;
}

describe('CvAgentService fallback paths', () => {
  let application: CvApplicationDocument;
  let session: CvAgentSessionDocument;
  let applications: { find: jest.Mock; findOne: jest.Mock; create: jest.Mock };
  let sessions: { findOne: jest.Mock; create: jest.Mock };
  let cvService: { getHelperProfile: jest.Mock; saveHelperProfile: jest.Mock };
  let client: {
    models: jest.Mock;
    session: jest.Mock;
    chat: jest.Mock;
    clearSession: jest.Mock;
    analyze: jest.Mock;
    answer: jest.Mock;
    generate: jest.Mock;
    revise: jest.Mock;
    download: jest.Mock;
    proposePublicProfile: jest.Mock;
  };
  let service: CvAgentService;

  beforeEach(() => {
    application = applicationDocument();
    session = sessionDocument();
    applications = {
      find: jest.fn().mockReturnValue({ sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }) }),
      findOne: jest.fn().mockResolvedValue(application),
      create: jest.fn().mockImplementation(async (value) => applicationDocument({ ...value, id: applicationId }))
    };
    sessions = {
      findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(session) }),
      create: jest.fn().mockResolvedValue(session)
    };
    cvService = {
      getHelperProfile: jest.fn().mockResolvedValue(null),
      saveHelperProfile: jest.fn()
    };
    client = {
      models: jest.fn(),
      session: jest.fn().mockResolvedValue({ messages: [] }),
      chat: jest.fn(),
      clearSession: jest.fn(),
      analyze: jest.fn().mockResolvedValue(remoteRun()),
      answer: jest.fn(),
      generate: jest.fn().mockResolvedValue(remoteRun()),
      revise: jest.fn().mockResolvedValue(remoteRun()),
      download: jest.fn().mockResolvedValue(Buffer.from('pdf')),
      proposePublicProfile: jest.fn().mockResolvedValue({ summary: 'Résumé', profile: { identity: {} } })
    };
    service = new CvAgentService(
      applications as unknown as Model<CvApplicationDocument>,
      sessions as unknown as Model<CvAgentSessionDocument>,
      cvService as unknown as CvService,
      client as unknown as CvAgentClientService
    );
  });

  it('uses stored generation settings when the request omits them', async () => {
    await service.generate(userId, applicationId, {});

    expect(client.generate).toHaveBeenCalledWith('run-edge', {
      selector: 'stored-selector',
      cvLang: 'en',
      includeLetter: false,
      letterLang: 'en'
    });
  });

  it('falls back to French when neither the request nor the record has a language', async () => {
    application.cvLang = '';
    application.letterLang = '';
    application.selector = '';

    await service.generate(userId, applicationId, {});

    expect(client.generate).toHaveBeenCalledWith('run-edge', {
      selector: '',
      cvLang: 'fr',
      includeLetter: false,
      letterLang: 'fr'
    });
  });

  it('uses revision defaults from an incomplete legacy record', async () => {
    application.cvLang = '';
    application.letterLang = '';
    application.includeLetter = false;

    await service.revise(userId, applicationId, { instruction: ' Révise ' });

    expect(client.revise).toHaveBeenCalledWith('run-edge', {
      instruction: 'Révise',
      selector: 'stored-selector',
      cvLang: 'fr',
      includeLetter: false,
      letterLang: 'fr'
    });
  });

  it('proposes a public profile without optional instruction, selector, or helper payload', async () => {
    await service.proposePublicProfile(userId, {});

    expect(client.proposePublicProfile).toHaveBeenCalledWith({
      currentProfile: {},
      instruction: '',
      selector: undefined
    });
  });

  it('does not change tracking metadata when an update payload is empty', async () => {
    await service.update(userId, applicationId, {});

    expect(application.status).toBe('draft');
    expect(application.notes).toBe('');
    expect(application.save).toHaveBeenCalled();
  });

  it('normalizes malformed optional arrays and nullable question fields', async () => {
    client.analyze.mockResolvedValueOnce(remoteRun({
      job: { company: 'unknown', title: 'Fallback role' },
      match: { matched_keywords: 'invalid', missing_keywords: null },
      brief: {
        verdict: 42,
        recommended_positioning: null,
        strengths: 'invalid',
        transferable_skills: 'invalid',
        gaps: null,
        blockers: 'invalid'
      },
      questions: [
        {
          source: 'deterministic',
          question_id: 7,
          question: 'Question',
          rationale: 'Raison',
          requirement: null
        }
      ],
      draft: {
        cv: {
          tagline: '',
          profile_summary: '',
          skill_groups: 'invalid',
          experiences: [null, {
            source_id: 12,
            display_title: ' Role ',
            context: null,
            objective: '',
            bullets: 'invalid'
          }]
        }
      }
    }));

    const result = await service.analyze(userId, {
      company: 'Fallback company',
      role: 'Fallback role',
      offerText: 'x'.repeat(60)
    });

    expect(result.analysis).toEqual({
      keywords: [],
      requiredSkills: [],
      strengths: [],
      gaps: [],
      recommendations: []
    });
    expect(result.targetedCv).toEqual({
      title: 'Fallback role',
      summary: '',
      skills: [],
      experiences: [{ company: '', role: 'Role', bullets: [] }]
    });
    expect(result.questions).toEqual([
      {
        source: 'deterministic',
        questionId: 7,
        question: 'Question',
        rationale: 'Raison',
        requirement: undefined
      }
    ]);
  });

  it('serializes both alternate and absent remote message dates', async () => {
    client.session.mockResolvedValueOnce({
      messages: [
        { role: 'assistant', content: 'Avec date', createdAt: '2026-07-18' },
        { role: 'user', content: 'Sans date' }
      ]
    });
    session.pendingPublicProfileSummary = undefined as unknown as string;
    session.pendingPublicProfile = undefined as unknown as Record<string, unknown>;

    const result = await service.getSession(userId);

    expect(result.messages).toEqual([
      { role: 'assistant', content: 'Avec date', createdAt: '2026-07-18' },
      { role: 'user', content: 'Sans date', createdAt: '' }
    ]);
    expect(result.pendingPublicProfileSummary).toBe('');
    expect(result.pendingPublicProfile).toBeNull();
  });

  it('uses safe fallback file names for punctuation-only labels', async () => {
    application.company = '---';
    application.role = '***';
    application.cvDownloadReady = true;

    await expect(service.download(userId, applicationId, 'cv')).resolves.toEqual({
      buffer: Buffer.from('pdf'),
      filename: 'document-document-CV.pdf'
    });
  });
});
