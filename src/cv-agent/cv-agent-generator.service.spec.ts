import { ServiceUnavailableException } from '@nestjs/common';
import { CvAgentGeneratorService } from './cv-agent-generator.service';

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
    jest.restoreAllMocks();
  });

  it('requires a configured provider', async () => {
    delete process.env.CV_AGENT_API_URL;
    const service = new CvAgentGeneratorService();

    await expect(
      service.chat({ profile: {}, messages: [{ role: 'user', content: 'Bonjour', createdAt: '2026-01-01' }] })
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('generates complete AltaCV and letter documents', async () => {
    const payload = {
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
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] })
    }) as unknown as typeof fetch;

    const service = new CvAgentGeneratorService();
    const result = await service.generate({
      company: 'Example',
      role: 'Ingénieur logiciel',
      language: 'fr',
      offerText: 'Une offre complète contenant suffisamment de texte pour présenter le poste et ses responsabilités.',
      profile: { identity: { summary: 'Profil général.' } },
      messages: []
    });

    expect(result.engine).toBe('llm');
    expect(result.templateName).toBe('AltaCV');
    expect(result.cvTex).toContain('\\documentclass{altacv}');
    expect(result.letterTex).toContain('\\documentclass{letter}');
  });

  it('continues the private conversation', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{"answer":"Information mémorisée."}' } }] })
    }) as unknown as typeof fetch;

    const service = new CvAgentGeneratorService();
    const result = await service.chat({
      profile: {},
      messages: [{ role: 'user', content: 'Je connais FastAPI.', createdAt: '2026-01-01' }]
    });

    expect(result).toEqual({ answer: 'Information mémorisée.', model: 'test-model' });
  });

  it('prepares a full public profile proposal', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ summary: 'Résumé actualisé.', profile: { identity: { title: 'Nouveau titre' } } }) } }]
      })
    }) as unknown as typeof fetch;

    const service = new CvAgentGeneratorService();
    const result = await service.proposePublicProfile({
      profile: { identity: { title: 'Ancien titre' } },
      messages: [],
      instruction: 'Actualise le titre.'
    });

    expect(result.summary).toBe('Résumé actualisé.');
    expect(result.profile).toEqual({ identity: { title: 'Nouveau titre' } });
  });
});
