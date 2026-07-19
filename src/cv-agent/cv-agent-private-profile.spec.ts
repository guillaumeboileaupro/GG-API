import { Model } from 'mongoose';
import { CvService } from '../cv/cv.service';
import { CvAgentDraft, CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentKnowledgeContext, CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvAgentService } from './cv-agent.service';
import { CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

type JsonRecord = Record<string, unknown>;

type PrivateService = {
  profile(userId: string, query: string): Promise<JsonRecord>;
  density(draft: CvAgentDraft, knowledge: CvAgentKnowledgeContext): {
    status: 'ok' | 'too_light';
    draftCharacters: number;
    medianReferenceCharacters: number;
    ratio: number;
  };
  referenceSnapshot(knowledge: CvAgentKnowledgeContext): JsonRecord[];
  asRecordArray(value: unknown): JsonRecord[];
  asStringArray(value: unknown): string[];
};

const draft: CvAgentDraft = {
  cv: {
    tagline: 'Ingénieur',
    profileSummary: 'Résumé',
    profilePositioning: 'Positionnement',
    profileBullets: ['A', 'B', 'C', 'D'],
    targetRoleFit: ['A', 'B', 'C', 'D'],
    experiences: [{
      sourceId: 'experience-1',
      context: 'Contexte',
      objective: 'Objectif',
      bullets: ['A', 'B', 'C', 'D']
    }],
    projects: [
      { sourceId: 'experience-1', title: 'Projet 1', description: 'D1', role: 'R1', skills: 'S1' },
      { sourceId: 'experience-1', title: 'Projet 2', description: 'D2', role: 'R2', skills: 'S2' }
    ],
    skillGroups: [1, 2, 3, 4, 5].map((index) => ({
      title: `Groupe ${index}`,
      skills: ['A', 'B', 'C', 'D', 'E']
    }))
  },
  coverLetterBody: ''
};

function context(overrides: Partial<CvAgentKnowledgeContext> = {}): CvAgentKnowledgeContext {
  return {
    decisionProfile: { structured: {}, sourceDocuments: [] },
    memoryFacts: [],
    workflowRules: {},
    references: [],
    sourceDigest: 'digest',
    ...overrides
  };
}

function createService(helperProfile: unknown, knowledgeContext: CvAgentKnowledgeContext) {
  const cvService = {
    getHelperProfile: jest.fn().mockResolvedValue(helperProfile),
    saveHelperProfile: jest.fn()
  };
  const knowledge = {
    context: jest.fn().mockResolvedValue(knowledgeContext),
    assertOwner: jest.fn(),
    ensure: jest.fn(),
    summary: jest.fn(),
    reimport: jest.fn()
  };
  const service = new CvAgentService(
    {} as Model<CvApplicationDocument>,
    {} as Model<CvAgentSessionDocument>,
    cvService as unknown as CvService,
    {} as CvAgentGeneratorService,
    {} as CvAgentRendererService,
    {} as CvAgentLatexService,
    knowledge as unknown as CvAgentKnowledgeService
  );
  return {
    service,
    internal: service as unknown as PrivateService,
    cvService,
    knowledge
  };
}

describe('CvAgentService private owner profile', () => {
  it('builds the complete private profile from decision data, facts and references', async () => {
    const privateKnowledge = context({
      decisionProfile: {
        structured: {
          experiences: [
            {
              employer: 'CNES',
              role: 'Ingénieur segment sol',
              period: '2023-2025',
              location: 'Nice',
              confirmed_activities: ['Chaînes L0 à L3', 'Validation scientifique']
            },
            {
              employer: 'Université d’Anvers',
              role: 'Chercheur',
              period: '2021-',
              location: 'Anvers',
              confirmed_activities: ['Einstein Telescope']
            }
          ],
          education: [
            { degree: 'Doctorat', institution: 'Université Côte d’Azur', period: '2017-2021' },
            { degree: 'Certification', institution: 'Inria', period: '2026-' }
          ],
          languages: {
            French: { level: 'native' },
            English: { status: 'professional' }
          },
          competencies: { python: { decision: 'yes' } },
          decision_semantics: { yes: 'confirmed' },
          hard_rules: ['no invention'],
          career_preferences: { target_roles: ['scientific software'] },
          match_engine_policy: { unknown_is_negative: false },
          limitations: ['no radar domain evidence']
        },
        sourceDocuments: [{ sourcePath: 'profile/skills.yaml' }]
      },
      memoryFacts: [
        { category: 'identity', fact_key: 'name', value: 'Guillaume Boileau', status: 'confirmed' },
        { category: 'identity', fact_key: 'email', value: 'guillaume@example.test', status: 'confirmed' },
        { category: 'identity', fact_key: 'phone', value: '+33 1 02 03 04 05', status: 'confirmed' },
        { category: 'identity', fact_key: 'location', value: 'Nice', status: 'confirmed' },
        { category: 'identity', fact_key: 'linkedin', value: 'https://linkedin.example', status: 'confirmed' },
        { category: 'identity', fact_key: 'orcid', value: '0000-0000', status: 'confirmed' }
      ],
      workflowRules: { factualOnly: true },
      references: [
        {
          sourceId: 'cv-spatial',
          filename: 'CV_spatial.tex',
          sourcePath: 'CV_spatial.tex',
          tagline: 'Logiciel spatial',
          score: 12,
          plainText: 'CV historique spatial complet',
          metrics: { characters: 9000, lines: 120, bulletLikeLines: 45 }
        }
      ]
    });
    const { internal } = createService(
      { profile: { identity: { links: {} }, skills: {}, experience: [], education: [] } },
      privateKnowledge
    );

    const profile = await internal.profile('507f1f77bcf86cd799439011', 'segment sol spatial');
    const identity = profile.identity as JsonRecord;
    const links = identity.links as JsonRecord;
    const experiences = profile.experience as JsonRecord[];
    const education = profile.education as JsonRecord[];
    const skills = profile.skills as JsonRecord;
    const privateProfile = profile.privateKnowledge as JsonRecord;

    expect(identity).toEqual(expect.objectContaining({
      fullName: 'Guillaume Boileau',
      email: 'guillaume@example.test',
      phone: '+33 1 02 03 04 05',
      location: 'Nice'
    }));
    expect(links).toEqual({ linkedin: 'https://linkedin.example', orcid: '0000-0000' });
    expect(experiences).toEqual([
      expect.objectContaining({ company: 'CNES', startDate: '2023', endDate: '2025' }),
      expect.objectContaining({ company: 'Université d’Anvers', startDate: '2021', endDate: null })
    ]);
    expect(education).toEqual([
      expect.objectContaining({ school: 'Université Côte d’Azur', endDate: '2021' }),
      expect.objectContaining({ school: 'Inria', endDate: null })
    ]);
    expect(skills.languages).toEqual(['French — native', 'English — professional']);
    expect(privateProfile).toEqual(expect.objectContaining({
      workflowRules: { factualOnly: true },
      historicalCvReferences: [expect.objectContaining({ filename: 'CV_spatial.tex', score: 12 })],
      hardRules: ['no invention']
    }));
  });

  it('keeps explicit helper identity and falls back to helper career data when decision arrays are empty', async () => {
    const helperExperience = [{ company: 'Helper company', role: 'Helper role' }];
    const helperEducation = [{ degree: 'Helper degree', school: 'Helper school' }];
    const { internal } = createService(
      {
        profile: {
          identity: {
            fullName: 'Explicit name',
            email: 'explicit@example.test',
            phone: '123',
            location: 'Sophia Antipolis',
            links: { linkedin: 'explicit-linkedin', orcid: 'explicit-orcid' }
          },
          experience: helperExperience,
          education: helperEducation,
          skills: { technical: ['Python'] }
        }
      },
      context({
        decisionProfile: { structured: { experiences: [], education: [], languages: {} }, sourceDocuments: [] },
        memoryFacts: [{ category: 'identity', fact_key: 'name', value: 'Ignored fact' }]
      })
    );

    const profile = await internal.profile('507f1f77bcf86cd799439011', 'python');
    expect(profile.identity).toEqual(expect.objectContaining({
      fullName: 'Explicit name',
      email: 'explicit@example.test',
      phone: '123',
      location: 'Sophia Antipolis',
      links: { linkedin: 'explicit-linkedin', orcid: 'explicit-orcid' }
    }));
    expect(profile.experience).toBe(helperExperience);
    expect(profile.education).toEqual(helperEducation);
  });

  it('covers density outcomes, empty references and reference snapshots', () => {
    const { internal } = createService(null, context());
    expect(internal.density(draft, context())).toEqual(expect.objectContaining({
      status: 'ok',
      medianReferenceCharacters: 0,
      ratio: 1
    }));

    const denseReferences = context({
      references: [
        {
          sourceId: 'zero', filename: 'zero.tex', sourcePath: 'zero.tex', tagline: '', score: 0,
          plainText: '', metrics: { characters: 0, lines: 0, bulletLikeLines: 0 }
        },
        {
          sourceId: 'large', filename: 'large.tex', sourcePath: 'large.tex', tagline: 'Dense', score: 9,
          plainText: 'dense', metrics: { characters: 100000, lines: 500, bulletLikeLines: 300 }
        }
      ]
    });
    expect(internal.density(draft, denseReferences)).toEqual(expect.objectContaining({
      status: 'too_light',
      medianReferenceCharacters: 100000
    }));
    expect(internal.referenceSnapshot(denseReferences)).toEqual([
      expect.objectContaining({ sourceId: 'zero', filename: 'zero.tex' }),
      expect.objectContaining({ sourceId: 'large', filename: 'large.tex', metrics: expect.any(Object) })
    ]);
    expect(internal.asRecordArray([null, {}, { value: 1 }])).toEqual([{ value: 1 }]);
    expect(internal.asStringArray([' A ', 2, '', 'B'])).toEqual(['A', 'B']);
  });
});
