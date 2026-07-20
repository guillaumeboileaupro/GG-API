import { ServiceUnavailableException } from '@nestjs/common';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentProviderService } from './cv-agent-provider.service';

const profile = {
  identity: { fullName: 'Guillaume Boileau', summary: 'Ingénieur scientifique' },
  experience: [
    {
      company: 'CNES', role: 'Ingénieur logiciel scientifique', startDate: '2023', endDate: '2025', location: 'Nice',
      bullets: ['Python', 'LISA'], description: 'Segment sol'
    },
    {
      company: 'Universiteit Antwerpen', role: 'Chercheur', startDate: '2021', endDate: '2023', location: 'Antwerp',
      bullets: ['Signal', 'MCMC'], description: 'Einstein Telescope'
    }
  ],
  skills: { languages: ['English'], programming: ['Python'], tools: ['Git'] }
};

const validAnalysis = {
  analysis: {
    keywords: ['Python'], requiredSkills: ['Radar'], strengths: ['Signal'], gaps: ['Radar métier'], recommendations: ['Candidater']
  },
  targetedCv: {
    title: 'Signal engineer', summary: 'Résumé', skills: ['Python'],
    experiences: [{ sourceId: 'experience-1', bullets: ['LISA', 'Python'] }]
  },
  questions: [{ question: 'Expérience radar ?', rationale: 'Change le positionnement', requirement: 'radar' }]
};

const validDraft = {
  cv: {
    tagline: 'Signal engineer',
    profileSummary: 'Ingénieur scientifique',
    profilePositioning: 'Logiciel et signal',
    profileBullets: ['A', 'B', 'C', 'D'],
    targetRoleFit: ['A', 'B', 'C', 'D'],
    experiences: [
      { sourceId: 'experience-1', context: 'Mission spatiale', objective: 'Fiabiliser la chaîne', bullets: ['A', 'B', 'C', 'D'] },
      { sourceId: 'experience-2', context: 'Détecteur', objective: 'Réduire le bruit', bullets: ['E', 'F', 'G', 'H'] }
    ],
    projects: [
      { sourceId: 'experience-1', title: 'Pipeline LISA', description: 'Chaîne scientifique', role: 'Développement', skills: 'Python, tests' },
      { sourceId: 'experience-2', title: 'Bruit newtonien', description: 'Analyse de signaux', role: 'Recherche', skills: 'Signal, MCMC' }
    ],
    skillGroups: [1, 2, 3, 4, 5].map((index) => ({ title: `Groupe ${index}`, skills: ['A', 'B', 'C', 'D', 'E'] }))
  },
  coverLetterBody: 'Lettre factuelle.'
};

describe('CvAgentGeneratorService', () => {
  let provider: { models: jest.Mock; parseStructured: jest.Mock };
  let service: CvAgentGeneratorService;

  beforeEach(() => {
    provider = {
      models: jest.fn().mockReturnValue({ active_selector: 'gemini:model', options: [] }),
      parseStructured: jest.fn()
    };
    service = new CvAgentGeneratorService(provider as unknown as CvAgentProviderService);
  });

  it('delegates the provider registry', () => {
    expect(service.models()).toEqual({ active_selector: 'gemini:model', options: [] });
  });

  it('continues a grounded chat and rejects empty or unsafe replies', async () => {
    provider.parseStructured.mockResolvedValueOnce({ payload: { answer: ' Réponse utile ' }, selector: 'gemini:model' });
    await expect(service.chat({ profile, messages: [], selector: 'gemini:model' }))
      .resolves.toEqual({ answer: 'Réponse utile', selector: 'gemini:model' });

    provider.parseStructured.mockResolvedValueOnce({ payload: { answer: '' }, selector: 'gemini:model' });
    await expect(service.chat({ profile, messages: [] })).rejects.toMatchObject({ message: 'cv_agent_answer_invalid' });

    provider.parseStructured.mockResolvedValueOnce({ payload: { answer: '\\input{secret}' }, selector: 'gemini:model' });
    await expect(service.chat({ profile, messages: [] })).rejects.toMatchObject({ message: 'cv_agent_model_content_unsafe' });
  });

  it('normalizes analysis and grounds selected experiences in the profile', async () => {
    provider.parseStructured.mockResolvedValueOnce({ payload: validAnalysis, selector: 'gemini:model' });
    const result = await service.analyze({
      profile,
      messages: [{ role: 'user', content: 'Je connais Python', createdAt: '2026' }],
      company: 'Example', role: 'Engineer', offerText: 'Offre', answers: [], selector: 'gemini:model'
    });
    expect(result).toEqual(expect.objectContaining({
      selector: 'gemini:model',
      analysis: validAnalysis.analysis,
      targetedCv: expect.objectContaining({
        title: 'Signal engineer',
        experiences: [{
          company: 'CNES', role: 'Ingénieur logiciel scientifique', startDate: '2023', endDate: '2025', location: 'Nice', bullets: ['LISA', 'Python']
        }]
      }),
      questions: [{ source: 'llm', questionId: 1, question: 'Expérience radar ?', rationale: 'Change le positionnement', requirement: 'radar' }]
    }));
    expect(provider.parseStructured).toHaveBeenCalledWith(expect.objectContaining({
      value: expect.objectContaining({
        allExperiences: expect.arrayContaining([expect.objectContaining({ sourceId: 'experience-1', company: 'CNES' })])
      })
    }));
  });

  it('uses the requested role as fallback and limits questions', async () => {
    provider.parseStructured.mockResolvedValueOnce({
      selector: 'gemini:model',
      payload: {
        ...validAnalysis,
        targetedCv: { ...validAnalysis.targetedCv, title: '', experiences: [] },
        questions: Array.from({ length: 10 }, (_, index) => ({ question: `Q${index}`, rationale: 'R', requirement: '' }))
      }
    });
    const result = await service.analyze({ profile, messages: [], company: 'C', role: 'Fallback', offerText: 'O', answers: [] });
    expect(result.targetedCv.title).toBe('Fallback');
    expect(result.questions).toHaveLength(8);
    expect(result.questions[0].requirement).toBeUndefined();
  });

  it('rejects analysis referencing unknown or unsafe sources', async () => {
    provider.parseStructured.mockResolvedValueOnce({
      payload: { ...validAnalysis, targetedCv: { ...validAnalysis.targetedCv, experiences: [{ sourceId: 'unknown', bullets: [] }] } },
      selector: 'gemini:model'
    });
    await expect(service.analyze({ profile, messages: [], company: 'C', role: 'R', offerText: 'O', answers: [] }))
      .rejects.toMatchObject({ message: 'cv_agent_unknown_experience_source' });

    provider.parseStructured.mockResolvedValueOnce({
      payload: { ...validAnalysis, analysis: { ...validAnalysis.analysis, recommendations: ['\\documentclass{evil}'] } },
      selector: 'gemini:model'
    });
    await expect(service.analyze({ profile, messages: [], company: 'C', role: 'R', offerText: 'O', answers: [] }))
      .rejects.toMatchObject({ message: 'cv_agent_model_content_unsafe' });
  });

  it('generates, fact-checks and maps a complete structured draft', async () => {
    provider.parseStructured
      .mockResolvedValueOnce({ payload: validDraft, selector: 'gemini:model' })
      .mockResolvedValueOnce({ payload: { valid: true, issues: [], correctedDraft: validDraft }, selector: 'gemini:model' });
    const result = await service.generate({
      profile,
      messages: [],
      company: 'Example', role: 'Engineer', offerText: 'Offre', answers: [],
      analysis: validAnalysis.analysis,
      cvLang: 'fr', includeLetter: true, letterLang: 'fr', selector: 'gemini:model'
    });
    expect(result.draft.coverLetterBody).toBe('Lettre factuelle.');
    expect(result.targetedCv).toEqual(expect.objectContaining({
      title: 'Signal engineer',
      experiences: expect.arrayContaining([expect.objectContaining({ company: 'CNES', role: 'Ingénieur logiciel scientifique' })])
    }));
    expect(provider.parseStructured).toHaveBeenNthCalledWith(2, expect.objectContaining({ schemaName: 'cv_agent_fact_check' }));
  });

  it('passes template, truthfulness and domain safety rules to the generation prompts', async () => {
    provider.parseStructured
      .mockResolvedValueOnce({ payload: validDraft, selector: 'gemini:model' })
      .mockResolvedValueOnce({ payload: { valid: true, issues: [], correctedDraft: validDraft }, selector: 'gemini:model' });

    await service.generate({
      profile,
      messages: [],
      company: 'INEO', role: 'Ingénieur data radar FPGA', offerText: 'Offre', answers: [],
      analysis: validAnalysis.analysis,
      cvLang: 'fr', includeLetter: true, letterLang: 'fr', selector: 'gemini:model'
    });

    expect(provider.parseStructured).toHaveBeenNthCalledWith(1, expect.objectContaining({
      system: expect.stringContaining('ne reconstruis jamais le document depuis zéro')
    }));
    expect(provider.parseStructured).toHaveBeenNthCalledWith(1, expect.objectContaining({
      system: expect.stringContaining('architecture de code')
    }));
    expect(provider.parseStructured).toHaveBeenNthCalledWith(1, expect.objectContaining({
      system: expect.stringContaining('développeur VHDL/Verilog')
    }));
    expect(provider.parseStructured).toHaveBeenNthCalledWith(2, expect.objectContaining({
      system: expect.stringContaining('expert IA')
    }));
  });

  it('supports revision context and an omitted letter', async () => {
    const withoutLetter = { ...validDraft, coverLetterBody: '' };
    provider.parseStructured
      .mockResolvedValueOnce({ payload: withoutLetter, selector: 'groq:model' })
      .mockResolvedValueOnce({ payload: { valid: true, issues: [], correctedDraft: withoutLetter }, selector: 'groq:model' });
    const result = await service.generate({
      profile, messages: [], company: 'C', role: 'R', offerText: 'O', answers: [], analysis: validAnalysis.analysis,
      cvLang: 'en', includeLetter: false, letterLang: 'en', revisionInstruction: 'Insiste sur le signal',
      previousDraft: validDraft, selector: 'groq:model'
    });
    expect(result.draft.coverLetterBody).toBe('');
    expect(provider.parseStructured).toHaveBeenNthCalledWith(1, expect.objectContaining({
      value: expect.objectContaining({ previousDraft: validDraft })
    }));
  });

  it('rejects unknown, duplicate and incomplete draft structures', async () => {
    const cases = [
      [{ ...validDraft, cv: { ...validDraft.cv, experiences: [{ ...validDraft.cv.experiences[0], sourceId: 'unknown' }] } }, 'cv_agent_unknown_experience_source'],
      [{ ...validDraft, cv: { ...validDraft.cv, experiences: [validDraft.cv.experiences[0], validDraft.cv.experiences[0]] } }, 'cv_agent_duplicate_experience_source'],
      [{ ...validDraft, cv: { ...validDraft.cv, projects: [validDraft.cv.projects[0]] } }, 'cv_agent_project_count_invalid'],
      [{ ...validDraft, cv: { ...validDraft.cv, projects: [validDraft.cv.projects[0], { ...validDraft.cv.projects[1], title: validDraft.cv.projects[0].title }] } }, 'cv_agent_duplicate_project'],
      [{ ...validDraft, cv: { ...validDraft.cv, skillGroups: validDraft.cv.skillGroups.slice(0, 4) } }, 'cv_agent_skill_group_count_invalid'],
      [{ ...validDraft, cv: { ...validDraft.cv, skillGroups: [validDraft.cv.skillGroups[0], { ...validDraft.cv.skillGroups[1], title: 'Groupe 1' }, ...validDraft.cv.skillGroups.slice(2)] } }, 'cv_agent_duplicate_skill_group'],
      [{ ...validDraft, cv: { ...validDraft.cv, profileBullets: ['A'] } }, 'cv_agent_structured_count_invalid']
    ] as Array<[Record<string, unknown>, string]>;

    for (const [invalidDraft, message] of cases) {
      provider.parseStructured.mockReset();
      provider.parseStructured.mockResolvedValueOnce({ payload: invalidDraft, selector: 'gemini:model' });
      await expect(service.generate({
        profile, messages: [], company: 'C', role: 'R', offerText: 'O', answers: [], analysis: validAnalysis.analysis,
        cvLang: 'fr', includeLetter: true, letterLang: 'fr'
      })).rejects.toMatchObject({ message });
    }
  });

  it('rejects an absent experience list, invalid project source, unsafe text and missing letter', async () => {
    const cases = [
      [{ ...validDraft, cv: { ...validDraft.cv, experiences: [] } }, 'cv_agent_draft_experiences_missing'],
      [{ ...validDraft, cv: { ...validDraft.cv, projects: [{ ...validDraft.cv.projects[0], sourceId: 'unknown' }, validDraft.cv.projects[1]] } }, 'cv_agent_unknown_project_source'],
      [{ ...validDraft, cv: { ...validDraft.cv, tagline: '\\begin{evil}' } }, 'cv_agent_model_content_unsafe'],
      [{ ...validDraft, coverLetterBody: '' }, 'cv_agent_structured_content_invalid']
    ] as Array<[Record<string, unknown>, string]>;
    for (const [invalidDraft, message] of cases) {
      provider.parseStructured.mockReset();
      provider.parseStructured.mockResolvedValueOnce({ payload: invalidDraft, selector: 'gemini:model' });
      await expect(service.generate({
        profile, messages: [], company: 'C', role: 'R', offerText: 'O', answers: [], analysis: validAnalysis.analysis,
        cvLang: 'fr', includeLetter: true, letterLang: 'fr'
      })).rejects.toMatchObject({ message });
    }
  });

  it('proposes a complete public profile and rejects invalid proposals', async () => {
    provider.parseStructured.mockResolvedValueOnce({
      payload: { summary: 'Mise à jour du titre', profile: { identity: { fullName: 'Guillaume' } } },
      selector: 'gemini:model'
    });
    await expect(service.proposePublicProfile({ profile, messages: [], instruction: 'Actualise', selector: 'gemini:model' }))
      .resolves.toEqual({ summary: 'Mise à jour du titre', profile: { identity: { fullName: 'Guillaume' } }, selector: 'gemini:model' });

    provider.parseStructured.mockResolvedValueOnce({ payload: { summary: '', profile: {} }, selector: 'gemini:model' });
    await expect(service.proposePublicProfile({ profile, messages: [], instruction: '' }))
      .rejects.toMatchObject({ message: 'cv_agent_public_profile_invalid' });

    provider.parseStructured.mockResolvedValueOnce({ payload: { summary: '\\input{x}', profile: { identity: {} } }, selector: 'gemini:model' });
    await expect(service.proposePublicProfile({ profile, messages: [], instruction: '' }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('normalizes missing optional profile fields', async () => {
    provider.parseStructured.mockResolvedValueOnce({
      payload: { ...validAnalysis, targetedCv: { ...validAnalysis.targetedCv, experiences: [] }, questions: [] },
      selector: 'gemini:model'
    });
    await expect(service.analyze({ profile: { experience: [null, { company: 'Only company' }] }, messages: [], company: 'C', role: 'R', offerText: 'O', answers: [] }))
      .resolves.toEqual(expect.objectContaining({ targetedCv: expect.objectContaining({ experiences: [] }) }));
  });
});
