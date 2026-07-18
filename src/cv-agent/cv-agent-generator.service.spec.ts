import { CvAgentGeneratorService } from './cv-agent-generator.service';

describe('CvAgentGeneratorService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('generates a targeted application locally without an external service', async () => {
    delete process.env.CV_AGENT_API_URL;
    delete process.env.CV_AGENT_API_KEY;
    delete process.env.CV_AGENT_MODEL;

    const service = new CvAgentGeneratorService();
    const result = await service.generate({
      company: 'Example Space',
      role: 'Ingénieur logiciel spatial',
      language: 'fr',
      offerText:
        'Nous recherchons un ingénieur Python TypeScript pour développer un segment sol, assurer les tests, la validation et le traitement de données scientifiques.',
      profile: {
        identity: {
          summary: 'Ingénieur scientifique spécialisé dans les chaînes de données spatiales.'
        },
        experience: [
          {
            company: 'CNES',
            role: 'Ingénieur segment sol LISA',
            location: 'France',
            bullets: ['Développement de chaînes de données', 'Tests de non-régression et validation']
          },
          {
            company: 'Autre',
            role: 'Mission sans rapport',
            bullets: ['Communication générale']
          }
        ],
        skills: {
          programming: ['Python', 'TypeScript'],
          tools: ['GitLab CI', 'Docker'],
          languages: ['Français', 'Anglais']
        }
      }
    });

    expect(result.engine).toBe('local');
    expect(result.targetedCv.title).toBe('Ingénieur logiciel spatial');
    expect(result.targetedCv.experiences[0]).toMatchObject({ company: 'CNES' });
    expect(result.targetedCv.skills).toContain('Python');
    expect(result.coverLetter).toContain('Example Space');
  });

  it('does not invent profile experiences when none exist', async () => {
    delete process.env.CV_AGENT_API_URL;
    delete process.env.CV_AGENT_API_KEY;
    delete process.env.CV_AGENT_MODEL;

    const service = new CvAgentGeneratorService();
    const result = await service.generate({
      company: 'Example',
      role: 'Chef de projet',
      language: 'fr',
      offerText: 'Pilotage de projet technique, coordination, documentation et gestion des risques pour une équipe internationale.',
      profile: { identity: { summary: 'Profil général.' }, experience: [], skills: {} }
    });

    expect(result.targetedCv.experiences).toEqual([]);
    expect(result.engine).toBe('local');
  });
});
