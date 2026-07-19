import { ServiceUnavailableException } from '@nestjs/common';
import { Model } from 'mongoose';
import { CvService } from '../cv/cv.service';
import {
  CvAgentDraft,
  CvAgentGeneratorService
} from './cv-agent-generator.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentProviderService } from './cv-agent-provider.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvAgentService } from './cv-agent.service';
import { CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

type JsonRecord = Record<string, unknown>;

type ProviderPrivate = {
  callCompatible(
    option: JsonRecord,
    key: string,
    system: string,
    user: string,
    schemaName: string,
    schema: JsonRecord
  ): Promise<string>;
  fetchJson(url: string, body: JsonRecord, headers: Record<string, string>): Promise<unknown>;
};

type GeneratorPrivate = {
  targetedFromDraft(
    draft: CvAgentDraft,
    context: { profile: JsonRecord; experiences: Array<JsonRecord & { sourceId: string }> },
    fallbackRole: string
  ): unknown;
  groundedContext(profile: JsonRecord): {
    profile: JsonRecord;
    experiences: Array<JsonRecord & { sourceId: string; endDate: string | null }>;
  };
  asRecordArray(value: unknown): JsonRecord[];
};

type RendererPrivate = {
  validateSectionOrder(tex: string): void;
  sourceExperiences(profile: JsonRecord): Array<{ sourceId: string; endDate: string | null }>;
  period(startDate: string, endDate: string | null): string;
  asRecordArray(value: unknown): JsonRecord[];
};

type ServicePrivate = {
  asAnswers(value: unknown): Array<{ questionId?: number; question: string; answer: string }>;
  asDraft(value: unknown): CvAgentDraft | undefined;
  asRecord(value: unknown): JsonRecord;
  serializeSession(session: CvAgentSessionDocument): unknown;
  slug(value: string): string;
};

function response(value: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => value,
    text: async () => JSON.stringify(value)
  } as unknown as Response;
}

const schema: JsonRecord = {
  type: 'object',
  required: ['answer'],
  properties: { answer: { type: 'string' } }
};

const draft: CvAgentDraft = {
  cv: {
    tagline: '',
    profileSummary: 'Résumé',
    profilePositioning: 'Positionnement',
    profileBullets: ['A', 'B', 'C', 'D'],
    targetRoleFit: ['A', 'B', 'C', 'D'],
    experiences: [{ sourceId: 'experience-1', context: 'Contexte', objective: 'Objectif', bullets: ['A', 'B', 'C', 'D'] }],
    projects: [
      { sourceId: 'experience-1', title: 'Projet 1', description: 'D1', role: 'R1', skills: 'S1' },
      { sourceId: 'experience-1', title: 'Projet 2', description: 'D2', role: 'R2', skills: 'S2' }
    ],
    skillGroups: [1, 2, 3, 4, 5].map((index) => ({ title: `G${index}`, skills: ['A', 'B', 'C', 'D', 'E'] }))
  },
  coverLetterBody: ''
};

describe('CV agent branch coverage', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('covers provider defaults, implicit selector, non-object JSON and empty schema names', async () => {
    process.env.CV_AGENT_PROVIDER = '   ';
    process.env.CV_AGENT_MODEL = '   ';
    process.env.GEMINI_API_KEY = 'key';
    const provider = new CvAgentProviderService();
    expect(provider.models().active_selector).toBe('gemini:gemini-3.5-flash');

    global.fetch = jest.fn().mockResolvedValueOnce(response({
      candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }]
    })) as unknown as typeof fetch;
    await expect(provider.parseStructured<{ answer: string }>({
      schemaName: 'implicit', schema, system: 'system', value: {}
    })).resolves.toEqual({ payload: { answer: 'ok' }, selector: 'gemini:gemini-3.5-flash' });

    global.fetch = jest.fn().mockResolvedValueOnce(response({
      candidates: [{ content: { parts: [{ text: '[]' }] } }]
    })) as unknown as typeof fetch;
    await expect(provider.parseStructured({
      schemaName: 'array', schema, system: 'system', value: {}
    })).rejects.toMatchObject({ message: 'cv_agent_provider_invalid_json' });

    process.env.OPENAI_API_KEY = 'openai-key';
    global.fetch = jest.fn().mockResolvedValueOnce(response({ output_text: '{"answer":"ok"}' })) as unknown as typeof fetch;
    await provider.parseStructured({
      selector: 'openai:gpt-5.5', schemaName: '', schema, system: 'system', value: {}
    });
    expect((global.fetch as jest.Mock).mock.calls[0][1].body).toContain('structured_response');
  });

  it('rethrows an unexpected compatible-provider implementation error', async () => {
    const provider = new CvAgentProviderService();
    const internal = provider as unknown as ProviderPrivate;
    const original = internal.fetchJson;
    internal.fetchJson = jest.fn().mockRejectedValue(new Error('unexpected'));
    await expect(internal.callCompatible(
      { provider: 'groq', model: 'model', baseUrl: 'https://example.test' },
      'key', 'system', 'user', 'schema', schema
    )).rejects.toThrow('unexpected');
    internal.fetchJson = original;
  });

  it('covers generator fallback title, missing grounded source and profile normalization branches', () => {
    const provider = { models: jest.fn(), parseStructured: jest.fn() };
    const generator = new CvAgentGeneratorService(provider as unknown as CvAgentProviderService);
    const internal = generator as unknown as GeneratorPrivate;
    const context = {
      profile: {},
      experiences: [{
        sourceId: 'experience-1', company: 'CNES', role: 'Engineer', startDate: '', endDate: null,
        location: '', bullets: [], description: ''
      }]
    };

    const targeted = internal.targetedFromDraft(draft, context, 'Fallback role') as { title: string };
    expect(targeted.title).toBe('Fallback role');

    expect(() => internal.targetedFromDraft(
      { ...draft, cv: { ...draft.cv, experiences: [{ ...draft.cv.experiences[0], sourceId: 'missing' }] } },
      context,
      'Role'
    )).toThrow(ServiceUnavailableException);

    const grounded = internal.groundedContext({
      experience: [
        { company: '', role: 'Role only', startDate: '', endDate: null },
        { company: 'Company', role: '', startDate: '', endDate: undefined },
        { company: '', role: '' }
      ]
    });
    expect(grounded.experiences).toHaveLength(2);
    expect(grounded.experiences[0].endDate).toBeNull();
    expect(grounded.experiences[1].endDate).toBeNull();
    expect(internal.asRecordArray('invalid')).toEqual([]);
  });

  it('covers renderer default identity, invalid section order and empty-array normalization', () => {
    const renderer = new CvAgentRendererService();
    const internal = renderer as unknown as RendererPrivate;
    const profile = {
      identity: { links: {} },
      experience: [{ company: 'Company', role: 'Role', startDate: '', endDate: '2025', location: '' }],
      education: [],
      skills: {},
      interests: []
    };
    const tex = renderer.renderCv(profile, {
      ...draft,
      cv: {
        ...draft.cv,
        tagline: 'Tagline',
        experiences: [{ ...draft.cv.experiences[0], sourceId: 'experience-1' }],
        projects: draft.cv.projects.map((project) => ({ ...project, sourceId: 'experience-1' }))
      }
    });
    expect(tex).toContain('\\name{BOILEAU Guillaume}');
    expect(tex).toContain(' à 2025');
    expect(internal.period('', '2025')).toBe(' à 2025');
    expect(internal.sourceExperiences({ experience: [{ company: 'C', role: 'R', endDate: undefined }] })[0].endDate).toBeNull();
    expect(internal.asRecordArray('invalid')).toEqual([]);
    expect(() => internal.validateSectionOrder('\\cvsection{Wrong}')).toThrow(ServiceUnavailableException);
  });

  it('covers service parsing, legacy serialization and safe filename fallbacks', () => {
    const service = new CvAgentService(
      {} as Model<CvApplicationDocument>,
      {} as Model<CvAgentSessionDocument>,
      {} as CvService,
      {} as CvAgentGeneratorService,
      {} as CvAgentRendererService,
      {} as CvAgentLatexService,
      {} as CvAgentKnowledgeService
    );
    const internal = service as unknown as ServicePrivate;

    expect(internal.asAnswers('invalid')).toEqual([]);
    expect(internal.asAnswers([
      null,
      { questionId: 'wrong', question: 12, answer: false },
      { questionId: 2, question: 'Question', answer: 'Answer' }
    ])).toEqual([{ questionId: 2, question: 'Question', answer: 'Answer' }]);

    expect(internal.asDraft(null)).toBeUndefined();
    expect(internal.asDraft([])).toBeUndefined();
    expect(internal.asDraft('invalid')).toBeUndefined();
    expect(internal.asDraft({ cv: {} })).toEqual({ cv: {} });
    expect(internal.asRecord(null)).toEqual({});
    expect(internal.asRecord([])).toEqual({});

    expect(internal.serializeSession({
      messages: undefined,
      pendingPublicProfileSummary: undefined,
      pendingPublicProfile: undefined
    } as unknown as CvAgentSessionDocument)).toEqual({
      messages: [],
      pendingPublicProfileSummary: '',
      pendingPublicProfile: null
    });
    expect(internal.slug('---')).toBe('document');
  });
});
