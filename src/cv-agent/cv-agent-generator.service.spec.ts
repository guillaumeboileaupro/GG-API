import { ServiceUnavailableException } from '@nestjs/common';
import { CvAgentGeneratorService } from './cv-agent-generator.service';

const validPayload = {
  analysis: {
    keywords: ['typescript'],
    requiredSkills: ['TypeScript'],
    strengths: ['Expérience TypeScript'],
    gaps: [],
    recommendations: ['Rester factuel']
  },
  targetedCv: {
    title: 'Ingénieur logiciel',
    summary: 'Profil ciblé.',
    skills: ['TypeScript'],
    experiences: [
      {
        company: 'CNES',
        role: 'Ingénieur',
        startDate: '2023',
        endDate: '2025',
        location: 'France',
        bullets: ['Développement et validation']
      }
    ]
  },
  coverLetter: 'Madame, Monsieur,\nLettre factuelle.',
  cvTex: '\\documentclass{altacv}\n\\begin{document}\nCV\n\\end{document}',
  letterTex: '\\documentclass{letter}\n\\begin{document}\nLettre\n\\end{document}',
  templateName: 'AltaCV'
};

function providerResponse(content: string, ok = true) {
  return {
    ok,
    json: async () => ({ choices: [{ message: { content } }] })
  };
}

function generationInput() {
  return {
    company: 'Example',
    role: 'Ingénieur logiciel',
    language: 'fr',
    offerText: 'Une offre complète contenant suffisamment de texte pour présenter le poste et ses responsabilités.',
    profile: { identity: { summary: 'Profil général.' } },
    messages: []
  };
}

describe('CvAgentGeneratorService', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.CV_AGENT_API_URL = 'https://example.test/chat';
    process.env.CV_AGENT_API_KEY = 'secret';
    process.env.CV_AGENT_MODEL = 'test-model';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each(['CV_AGENT_API_URL', 'CV_AGENT_API_KEY', 'CV_AGENT_MODEL'])('requires configured %s', async (key) => {
    delete process.env[key];
    const service = new CvAgentGeneratorService();

    await expect(
      service.chat({ profile: {}, messages: [{ role: 'user', content: 'Bonjour', createdAt: '2026-01-01' }] })
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('generates complete AltaCV and letter documents', async () => {
    global.fetch = jest.fn().mockResolvedValue(providerResponse(JSON.stringify(validPayload))) as unknown as typeof fetch;

    const service = new CvAgentGeneratorService();
    const result = await service.generate(generationInput());

    expect(result.engine).toBe('llm');
    expect(result.templateName).toBe('AltaCV');
    expect(result.cvTex).toContain('\\documentclass{altacv}');
    expect(result.letterTex).toContain('\\documentclass{letter}');
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.test/chat',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authorization: 'Bearer secret' })
      })
    );
  });

  it('normalizes mixed arrays, missing optional fields and an empty title', async () => {
    const payload = {
      ...validPayload,
      analysis: {
        keywords: ['typescript', 4, ''],
        requiredSkills: null,
        strengths: ['TypeScript'],
        gaps: 'invalid',
        recommendations: ['Rester factuel', null]
      },
      targetedCv: {
        title: '',
        summary: 12,
        skills: ['TypeScript', false],
        experiences: [
          null,
          'invalid',
          {
            company: 'CNES',
            role: 'Ingénieur',
            startDate: '',
            endDate: null,
            location: 4,
            bullets: ['Validation', 5]
          }
        ]
      }
    };
    global.fetch = jest.fn().mockResolvedValue(providerResponse(`\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\n`)) as unknown as typeof fetch;

    const service = new CvAgentGeneratorService();
    const result = await service.generate(generationInput());

    expect(result.targetedCv.title).toBe('Ingénieur logiciel');
    expect(result.targetedCv.summary).toBe('');
    expect(result.targetedCv.skills).toEqual(['TypeScript']);
    expect(result.targetedCv.experiences).toEqual([
      {
        company: 'CNES',
        role: 'Ingénieur',
        startDate: undefined,
        endDate: undefined,
        location: undefined,
        bullets: ['Validation']
      }
    ]);
    expect(result.analysis.requiredSkills).toEqual([]);
    expect(result.analysis.gaps).toEqual([]);
  });

  it('continues the private conversation', async () => {
    global.fetch = jest.fn().mockResolvedValue(providerResponse('{"answer":"Information mémorisée."}')) as unknown as typeof fetch;

    const service = new CvAgentGeneratorService();
    const result = await service.chat({
      profile: {},
      messages: [{ role: 'user', content: 'Je connais FastAPI.', createdAt: '2026-01-01' }]
    });

    expect(result).toEqual({ answer: 'Information mémorisée.', model: 'test-model' });
  });

  it('rejects an empty chat answer', async () => {
    global.fetch = jest.fn().mockResolvedValue(providerResponse('{"answer":42}')) as unknown as typeof fetch;
    await expect(new CvAgentGeneratorService().chat({ profile: {}, messages: [] })).rejects.toMatchObject({
      message: 'cv_agent_answer_invalid'
    });
  });

  it('prepares a full public profile proposal', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      providerResponse(JSON.stringify({ summary: 'Résumé actualisé.', profile: { identity: { title: 'Nouveau titre' } } }))
    ) as unknown as typeof fetch;

    const service = new CvAgentGeneratorService();
    const result = await service.proposePublicProfile({
      profile: { identity: { title: 'Ancien titre' } },
      messages: [],
      instruction: 'Actualise le titre.'
    });

    expect(result.summary).toBe('Résumé actualisé.');
    expect(result.profile).toEqual({ identity: { title: 'Nouveau titre' } });
  });

  it.each([
    { summary: '', profile: { identity: {} } },
    { summary: 'Résumé', profile: [] },
    { summary: 'Résumé', profile: {} }
  ])('rejects an incomplete public profile proposal %#', async (payload) => {
    global.fetch = jest.fn().mockResolvedValue(providerResponse(JSON.stringify(payload))) as unknown as typeof fetch;
    await expect(
      new CvAgentGeneratorService().proposePublicProfile({ profile: {}, messages: [], instruction: 'Actualise' })
    ).rejects.toMatchObject({ message: 'cv_agent_public_profile_invalid' });
  });

  it.each([
    [{}, 'cv_agent_provider_invalid_json'],
    [{ ...validPayload, analysis: null }, 'cv_agent_generation_invalid'],
    [{ ...validPayload, targetedCv: null }, 'cv_agent_generation_invalid'],
    [{ ...validPayload, cvTex: '\\documentclass{article}\\begin{document}x\\end{document}' }, 'cv_agent_generation_invalid'],
    [{ ...validPayload, cvTex: '\\documentclass{altacv}' }, 'cv_agent_generation_invalid'],
    [{ ...validPayload, letterTex: '\\documentclass{letter}' }, 'cv_agent_generation_invalid'],
    [{ ...validPayload, coverLetter: '' }, 'cv_agent_generation_invalid']
  ])('rejects an invalid generated application %#', async (payload, message) => {
    global.fetch = jest.fn().mockResolvedValue(providerResponse(JSON.stringify(payload))) as unknown as typeof fetch;
    await expect(new CvAgentGeneratorService().generate(generationInput())).rejects.toMatchObject({ message });
  });

  it('rejects a non-successful provider response', async () => {
    global.fetch = jest.fn().mockResolvedValue(providerResponse('{}', false)) as unknown as typeof fetch;
    await expect(new CvAgentGeneratorService().chat({ profile: {}, messages: [] })).rejects.toMatchObject({
      message: 'cv_agent_provider_failed'
    });
  });

  it('rejects an empty provider response', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ choices: [] }) }) as unknown as typeof fetch;
    await expect(new CvAgentGeneratorService().chat({ profile: {}, messages: [] })).rejects.toMatchObject({
      message: 'cv_agent_provider_empty'
    });
  });

  it.each(['not json', '[]', '{}'])('rejects invalid provider JSON %s', async (content) => {
    global.fetch = jest.fn().mockResolvedValue(providerResponse(content)) as unknown as typeof fetch;
    await expect(new CvAgentGeneratorService().chat({ profile: {}, messages: [] })).rejects.toBeInstanceOf(
      ServiceUnavailableException
    );
  });

  it('converts a network error into a controlled provider failure', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('network')) as unknown as typeof fetch;
    await expect(new CvAgentGeneratorService().chat({ profile: {}, messages: [] })).rejects.toMatchObject({
      message: 'cv_agent_provider_failed'
    });
  });

  it('aborts a provider request after the timeout', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn().mockImplementation((_url: string, options: RequestInit) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })
    ) as unknown as typeof fetch;

    const promise = new CvAgentGeneratorService().chat({ profile: {}, messages: [] });
    jest.advanceTimersByTime(90_000);

    await expect(promise).rejects.toMatchObject({ message: 'cv_agent_provider_failed' });
  });
});
