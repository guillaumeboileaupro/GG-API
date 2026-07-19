import { CvAgentDeterministicMatchService } from './cv-agent-deterministic-match.service';

describe('CvAgentDeterministicMatchService', () => {
  const service = new CvAgentDeterministicMatchService();

  it('ports decision-profile equivalents and competency statuses', () => {
    const result = service.enrich({
      identity: { fullName: 'Guillaume Boileau' },
      privateKnowledge: {
        profile: {
          importedProfile: {
            competencies: {
              signal_processing: {
                knowledge_status: 'confirmed_by_experience',
                confidence: 0.95,
                summary: 'Traitement du signal confirmé.',
                evidence: ['Travaux LISA et pipelines de signal.']
              },
              matlab: {
                knowledge_status: 'rejected',
                confidence: 1,
                summary: 'Compétence explicitement refusée.',
                evidence: ['Guillaume ne veut pas vendre MATLAB comme compétence principale.']
              },
              v_cycle: {
                knowledge_status: 'contradictory',
                confidence: 0.4,
                summary: 'Preuves insuffisantes et contradictoires.',
                evidence: ['Mention indirecte seulement.']
              }
            }
          }
        },
        criteria: {
          scoringWeights: { skillAlignment: 25, roleAlignment: 25, domainAlignment: 25, geographyAlignment: 15, writingStrategyAlignment: 10 },
          acceptedRoles: ['backend'],
          highPriorityDomains: ['spatial'],
          geography: { preferredLocations: ['Toulouse'] }
        }
      }
    }, 'Mission backend spatial à Toulouse', 'Backend engineer', {
      keywords: ['traitement du signal', 'MATLAB', 'système'],
      requiredSkills: [],
      strengths: [],
      gaps: [],
      recommendations: []
    });

    expect(result.competencyDecisions).toEqual(expect.arrayContaining([
      expect.objectContaining({ requirement: 'traitement du signal', decision: 'yes', confidence: 0.95 }),
      expect.objectContaining({ requirement: 'MATLAB', decision: 'rejected', confidence: 1 }),
      expect.objectContaining({ requirement: 'système', decision: 'contradictory', confidence: 0.4 })
    ]));
    expect(result.evidenceFacts).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'Travaux LISA et pipelines de signal.', requirement: 'traitement du signal', decision: 'yes' })
    ]));
    expect(result.score).toBeGreaterThan(50);
    expect(result.priority).toBe('forte');
  });

  it('falls back to textual evidence when no competency profile matches', () => {
    const result = service.enrich({
      experience: [{ role: 'Ingénieur Python', bullets: ['APIs NestJS et MongoDB'] }],
      privateKnowledge: { profile: {}, criteria: {} }
    }, 'Poste NestJS MongoDB', 'Engineer', {
      keywords: ['NestJS'],
      requiredSkills: ['MongoDB'],
      strengths: [],
      gaps: [],
      recommendations: []
    });

    expect(result.competencyDecisions).toEqual(expect.arrayContaining([
      expect.objectContaining({ requirement: 'NestJS', decision: 'yes' }),
      expect.objectContaining({ requirement: 'MongoDB', decision: 'yes' })
    ]));
  });
});
