import { Injectable } from '@nestjs/common';
import { CvAgentAnalysis, CvAgentCompetencyDecision } from './schemas/cv-application.schema';

type JsonRecord = Record<string, unknown>;

@Injectable()
export class CvAgentDeterministicMatchService {
  enrich(profile: JsonRecord, offer: string, role: string, analysis: CvAgentAnalysis): CvAgentAnalysis {
    const privateData = this.record(profile.privateKnowledge);
    const evidence = this.strings({
      publicProfile: this.publicPart(profile),
      canonicalProfile: privateData.profile,
      memory: privateData.memory,
      learnedFacts: privateData.learnedFacts || []
    }).filter((value) => value.length > 1);
    const requirements = this.unique([...analysis.requiredSkills, ...analysis.keywords]).slice(0, 40);
    const decisions = requirements.map((item) => this.decide(item, evidence));
    const profileScore = this.profileScore(decisions);
    const criteria = this.record(privateData.criteria);
    const criteriaScore = this.criteriaScore(criteria, `${role}\n${offer}`);
    const geographyScore = this.geographyScore(criteria, offer);
    const weights = this.record(criteria.scoringWeights);
    const score = Math.min(100, Math.round(
      profileScore * this.number(weights.skillAlignment, 25) / 100
      + criteriaScore * (this.number(weights.roleAlignment, 25) + this.number(weights.domainAlignment, 25)) / 100
      + geographyScore * this.number(weights.geographyAlignment, 15) / 100
      + this.number(weights.writingStrategyAlignment, 10)
    ));
    const partial = decisions.filter((item) => item.decision === 'partial');
    const missing = decisions.filter((item) => ['no_evidence', 'unknown', 'contradictory'].includes(item.decision));
    const warnings = [
      ...(partial.length ? [`Compétences partielles : ${partial.map((item) => item.requirement).join(', ')}`] : []),
      ...(missing.length ? [`Compétences sans preuve : ${missing.map((item) => item.requirement).join(', ')}`] : []),
      ...this.strings(criteria.forbiddenPhrasings).map((item) => `Formulation interdite : ${item}`)
    ];
    return {
      ...analysis,
      transferableSkills: analysis.transferableSkills?.length ? analysis.transferableSkills : partial.map((item) => item.requirement),
      blockers: analysis.blockers || [],
      score,
      profileScore,
      criteriaScore,
      geographyScore,
      priority: score >= 75 ? 'forte' : score >= 55 ? 'moyenne' : 'faible',
      matchLevel: analysis.matchLevel || (score >= 80 ? 'très bon match' : score >= 65 ? 'bon match' : score >= 50 ? 'match possible avec écarts' : 'match faible'),
      verdict: analysis.verdict || (score >= 75 ? 'Candidature prioritaire.' : score >= 55 ? 'Candidature pertinente avec écarts à traiter.' : 'Candidature peu prioritaire.'),
      recommendedPositioning: analysis.recommendedPositioning || analysis.recommendations[0] || '',
      competencyDecisions: decisions,
      evidenceFacts: decisions.flatMap((item) => item.evidence.map((value) => ({ value, requirement: item.requirement, decision: item.decision }))).slice(0, 20),
      warnings: this.unique([...(analysis.warnings || []), ...warnings])
    };
  }

  private decide(requirement: string, evidence: string[]): CvAgentCompetencyDecision {
    const expected = this.normalize(requirement);
    const expectedTokens = this.tokens(requirement);
    const direct = evidence.filter((item) => {
      const value = this.normalize(item);
      return value.includes(expected) || expected.includes(value);
    });
    if (direct.length) return { requirement, decision: 'yes', confidence: 1, summary: 'Compétence directement prouvée.', evidence: this.short(direct) };
    const related = evidence.map((value) => ({ value, score: this.overlap(expectedTokens, this.tokens(value)) }))
      .filter((item) => item.score >= 0.5).sort((a, b) => b.score - a.score);
    if (related.length) return { requirement, decision: 'partial', confidence: Math.min(0.9, related[0].score), summary: 'Compétence transférable ou partielle.', evidence: this.short(related.map((item) => item.value)) };
    return { requirement, decision: 'no_evidence', confidence: 0, summary: 'Aucune preuve dans la connaissance privée.', evidence: [] };
  }

  private profileScore(items: CvAgentCompetencyDecision[]): number {
    if (!items.length) return 50;
    return Math.round(100 * items.reduce((sum, item) => sum + (item.decision === 'yes' ? 1 : item.decision === 'partial' ? 0.5 : 0), 0) / items.length);
  }

  private criteriaScore(criteria: JsonRecord, text: string): number {
    return Math.min(100, (this.contains(text, this.strings(criteria.acceptedRoles)) ? 45 : 0)
      + (this.contains(text, this.strings(criteria.highPriorityDomains)) ? 45 : 0)
      + (!this.contains(text, this.strings(criteria.deprioritize)) ? 10 : 0));
  }

  private geographyScore(criteria: JsonRecord, text: string): number {
    const geo = this.record(criteria.geography);
    if (this.contains(text, this.strings(geo.preferredLocations))) return 100;
    if (this.contains(text, this.strings(geo.secondaryLocations))) return 70;
    return this.contains(text, typeof geo.primaryArea === 'string' ? [geo.primaryArea] : []) ? 90 : 40;
  }

  private strings(value: unknown): string[] {
    if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
    if (Array.isArray(value)) return value.flatMap((item) => this.strings(item));
    return value && typeof value === 'object' ? Object.values(value as JsonRecord).flatMap((item) => this.strings(item)) : [];
  }

  private record(value: unknown): JsonRecord { return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}; }
  private publicPart(profile: JsonRecord): JsonRecord { const { privateKnowledge: _, ...value } = profile; return value; }
  private normalize(value: string): string { return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  private tokens(value: string): Set<string> { return new Set((this.normalize(value).match(/[a-z0-9+#.-]{2,}/g) || []).filter((item) => !['avec', 'dans', 'pour', 'des', 'les', 'une', 'the', 'and'].includes(item))); }
  private overlap(left: Set<string>, right: Set<string>): number { if (!left.size) return 0; return [...left].filter((item) => right.has(item)).length / left.size; }
  private contains(text: string, values: string[]): boolean { const target = this.normalize(text); return values.some((item) => target.includes(this.normalize(item))); }
  private short(values: string[]): string[] { return this.unique(values).sort((a, b) => a.length - b.length).slice(0, 3).map((item) => item.slice(0, 320)); }
  private unique(values: string[]): string[] { return [...new Set(values.map((item) => item.trim()).filter(Boolean))]; }
  private number(value: unknown, fallback: number): number { return typeof value === 'number' && Number.isFinite(value) ? value : fallback; }
}
