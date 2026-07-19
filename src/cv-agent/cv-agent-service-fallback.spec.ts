import { BadRequestException } from '@nestjs/common';
import { Model } from 'mongoose';
import { CvService } from '../cv/cv.service';
import { CvAgentDraft, CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvAgentService } from './cv-agent.service';
import { CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

const userId = '507f1f77bcf86cd799439011';
const applicationId = '507f1f77bcf86cd799439012';

const analysis = {
  keywords: [],
  requiredSkills: [],
  strengths: [],
  gaps: [],
  recommendations: []
};

const targetedCv = {
  title: 'Engineer',
  summary: '',
  skills: [],
  experiences: []
};

const draft: CvAgentDraft = {
  cv: {
    tagline: 'Engineer',
    profileSummary: 'Résumé',
    profilePositioning: 'Positionnement',
    profileBullets: ['A', 'B', 'C', 'D'],
    targetRoleFit: ['A', 'B', 'C', 'D'],
    experiences: [{ sourceId: 'experience-1', context: 'C', objective: 'O', bullets: ['A', 'B', 'C', 'D'] }],
    projects: [
      { sourceId: 'experience-1', title: 'P1', description: 'D1', role: 'R1', skills: 'S1' },
      { sourceId: 'experience-1', title: 'P2', description: 'D2', role: 'R2', skills: 'S2' }
    ],
    skillGroups: [1, 2, 3, 4, 5].map((index) => ({ title: `G${index}`, skills: ['A', 'B', 'C', 'D', 'E'] }))
  },
  coverLetterBody: ''
};

function applicationDocument(): CvApplicationDocument {
  return {
    id: applicationId,
    agentRunId: 'run',
    company: 'Company',
    role: 'Role',
    offerUrl: '',
    offerText: 'Offer',
    cvLang: '',
    letterLang: '',
    includeLetter: false,
    selector: 'gemini:gemini-3.5-flash',
    variant: 'auto',
    status: 'draft',
    llmModel: '',
    analysis,
    targetedCv,
    questions: [],
    coverLetter: '',
    cvTex: '',
    letterTex: '',
    templateName: 'AltaCV',
    cvDownloadReady: false,
    letterDownloadReady: false,
    agentSnapshot: { answers: 'invalid', draft: null },
    notes: '',
    save: jest.fn().mockResolvedValue(undefined),
    deleteOne: jest.fn().mockResolvedValue(undefined),
    markModified: jest.fn()
  } as unknown as CvApplicationDocument;
}

function sessionDocument(): CvAgentSessionDocument {
  return {
    messages: undefined,
    pendingPublicProfile: null,
    pendingPublicProfileSummary: '',
    save: jest.fn().mockResolvedValue(undefined),
    markModified: jest.fn()
  } as unknown as CvAgentSessionDocument;
}

function removeLegacyMessages(session: CvAgentSessionDocument): void {
  delete (session as unknown as { messages?: unknown }).messages;
}

describe('CvAgentService legacy fallbacks', () => {
  let application: CvApplicationDocument;
  let session: CvAgentSessionDocument;
  let generator: {
    models: jest.Mock;
    chat: jest.Mock;
    analyze: jest.Mock;
    generate: jest.Mock;
    proposePublicProfile: jest.Mock;
  };
  let service: CvAgentService;

  beforeEach(() => {
    application = applicationDocument();
    session = sessionDocument();
    const applications = {
      find: jest.fn().mockReturnValue({ sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }) }),
      findOne: jest.fn().mockResolvedValue(application),
      create: jest.fn().mockImplementation(async (value) => ({ ...applicationDocument(), ...value }))
    };
    const sessions = {
      findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockReturnValue(Promise.resolve(session)) }),
      create: jest.fn().mockResolvedValue(session)
    };
    const cvService = {
      getHelperProfile: jest.fn().mockResolvedValue({ profile: [] }),
      saveHelperProfile: jest.fn()
    };
    generator = {
      models: jest.fn(),
      chat: jest.fn().mockResolvedValue({ answer: 'Reply', selector: 'gemini:gemini-3.5-flash' }),
      analyze: jest.fn().mockResolvedValue({
        selector: 'gemini:gemini-3.5-flash', analysis, targetedCv, questions: []
      }),
      generate: jest.fn().mockResolvedValue({
        selector: 'gemini:gemini-3.5-flash', analysis, targetedCv, questions: [], draft
      }),
      proposePublicProfile: jest.fn().mockResolvedValue({
        selector: 'gemini:gemini-3.5-flash', summary: 'Summary', profile: { identity: {} }
      })
    };
    const renderer = {
      renderCv: jest.fn().mockReturnValue('\\documentclass{altacv}\\begin{document}CV\\end{document}'),
      renderLetter: jest.fn()
    };
    const knowledge = {
      assertOwner: jest.fn().mockResolvedValue(undefined),
      ensure: jest.fn().mockResolvedValue({}),
      summary: jest.fn(),
      reimport: jest.fn(),
      context: jest.fn().mockResolvedValue({
        decisionProfile: { structured: {}, sourceDocuments: [] },
        memoryFacts: [],
        workflowRules: {},
        references: [],
        sourceDigest: ''
      })
    };
    service = new CvAgentService(
      applications as unknown as Model<CvApplicationDocument>,
      sessions as unknown as Model<CvAgentSessionDocument>,
      cvService as unknown as CvService,
      generator as unknown as CvAgentGeneratorService,
      renderer as unknown as CvAgentRendererService,
      { compile: jest.fn() } as unknown as CvAgentLatexService,
      knowledge as unknown as CvAgentKnowledgeService
    );
  });

  it('uses empty conversation arrays for legacy sessions in chat, analysis and answers', async () => {
    await service.chat(userId, { message: 'Hello' });
    expect(generator.chat).toHaveBeenCalledWith(expect.objectContaining({
      profile: expect.objectContaining({ identity: expect.objectContaining({ fullName: 'Guillaume Boileau' }) }),
      messages: [expect.objectContaining({ content: 'Hello' })]
    }));

    removeLegacyMessages(session);
    await service.analyze(userId, { company: 'Company', role: 'Role', offerText: 'x'.repeat(60) });
    expect(generator.analyze).toHaveBeenLastCalledWith(expect.objectContaining({
      profile: expect.objectContaining({ privateKnowledge: expect.any(Object) }),
      messages: []
    }));

    removeLegacyMessages(session);
    await service.answer(userId, applicationId, { answers: [{ question: 'Q', answer: 'A' }] });
    expect(generator.analyze).toHaveBeenLastCalledWith(expect.objectContaining({
      messages: [],
      selector: 'gemini:gemini-3.5-flash'
    }));
  });

  it('covers both public-profile context fallbacks for a legacy session', async () => {
    await expect(service.proposePublicProfile(userId, {})).rejects.toBeInstanceOf(BadRequestException);

    removeLegacyMessages(session);
    await service.proposePublicProfile(userId, { instruction: 'Update' });
    expect(generator.proposePublicProfile).toHaveBeenCalledWith(expect.objectContaining({
      profile: expect.objectContaining({ privateKnowledge: expect.any(Object) }),
      messages: [],
      instruction: 'Update'
    }));
  });

  it('falls back to French, stored includeLetter and an empty conversation during generation', async () => {
    removeLegacyMessages(session);
    const result = await service.generate(userId, applicationId, {});
    expect(generator.generate).toHaveBeenCalledWith(expect.objectContaining({
      profile: expect.objectContaining({ privateKnowledge: expect.any(Object) }),
      messages: [],
      answers: [],
      cvLang: 'fr',
      letterLang: 'fr',
      includeLetter: false,
      selector: 'gemini:gemini-3.5-flash'
    }));
    expect(result.letterDownloadReady).toBe(false);
  });
});
