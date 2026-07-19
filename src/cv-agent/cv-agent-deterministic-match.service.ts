import { Injectable } from '@nestjs/common';
import { CvAgentAnalysis, CvAgentCompetencyDecision } from './schemas/cv-application.schema';

type JsonRecord = Record<string, unknown>;

@Injectable()
export class CvAgentDeterministicMatchService {
  enrich(
    profile: JsonRecord,
    offerText: string,
    role: string,
    analysis: CvAgentAnalysis
  ): CvAgentAnalysis {
    const privateKnowledge = this.record(profile.privateKnowledge);
    const candidateKnowledge = {
      publicProfile: this.withoutPrivateKnowledge(profile),
      canonicalProfile: this.record(privateKnowledge.profile),
      memory: this.record(privateKnowledge.memory),
      learnedFacts: privateKnowledge.learnedFacts || []
    };
    const evidenceStrings = this.strings(candidateKnowledge)
      .map((value) => value.replace(/\s+/g, ' ').trim())
      .filter((value) => value.length >= 2);
    const requirements = this.unique([
      ...analysis.requiredSkills,
      ...analysis.keywords
    ]).slice(0, 40);
    const decisions = requirements.map((requirement) =>
      this.evaluateRequirement(requirement, evidenceStrings)
    );

    const profileScore = this.profileScore(decisions);
    const criteria = this.record(privateKnowledge.criteria);
    const criteriaScore = this.criteriaScore(criteria, `${role}\n${offerText}`);
    const geographyScore = this.geographyScore(criteria, offerText);
    const weights = this.record(criteria.scoringWeights);
    const skillWeight = this.number(weights.skillAlignment, 25);
    const roleWeight = this.number(weights.roleAlignment, 25);
    const domainWeight = this.number(weights.domainAlignment, 25);
    const geographyWeight = this.number(weights.geographyAlignment, 15);
    const writingWeight = this.number(weights.writingStrategyAlignment, 10);
    const score = Math.min(100, Math.round(
      profileScore * skillWeight / 100
      + criteriaScore * (roleWeight + domainWeight) / 100
      + geographyScore * geographyWeight / 100
      + writingWeight
    ));
    const priority: 'forte' | 'moyenne' | 'faible' = score >= 75
      ? 'forte'
      : score >= 55
        ? 'moyenne'
        : 'faible';
    const missing = decisions.filter((item) =>
      ['no_evidence', 'unknown', 'contradictory'].includes(item.decision)
    );
    const partial = decisions.filter((item) => item.decision === 'partial');
    const warnings = [
      ...(partial.length ? [`Compétences partielles ou à préciser : ${partial.map((item) => item.requirement).join(', ')}`] : []),
      ...(missing.length ? [`Compétences sans preuve ou inconnues : ${missing.map((item) => item.requirement).join(', ')}`] : []),
      ...this.strings(criteria.forbiddenPhrasings).map((phrase) => `Formulation à ne pas utiliser : ${phrase}`)
    ];
    const evidenceFacts = decisions
      .filter((item) => item.decision === 'yes' || item.decision === 'partial')
      .flatMap((item) => item.evidence.map((value) => ({
        value,
        requirement: item.requirement,
        decision: item.decision,
        confidence: item.confidence
      })))
      .slice(0, 20);

    return {
      ...analysis,
      score,
      profileScore,
      criteriaScore,
      geographyScore,
      priority,
      matchLevel: analysis.matchLevel || this.matchLevel(score),
      verdict: analysis.verdict || this.verdict(score),
      recommendedPositioning: analysis.recommendedPositioning || analysis.recommendations[0] || '',
      competencyDecisions: decisions,
      evidenceFacts,
      warnings: this.unique([...analysis.warnings, ...warnings])
    };
  }

  private evaluateRequirement(
    requirement: string,
    evidenceStrings: string[]
  ): CvAgentCompetencyDecision {
    const normalizedRequirement = this.normalize(requirement);
    const tokens = this.tokens(requirement);
    const direct = evidenceStrings.filter((value) => {
      const normalized = this.normalize(value);
      return normalized.includes(normalizedRequirement) || normalizedRequirement.includes(normalized);
    });
    if (direct.length) {
      return {
        requirement,
        decision: 'yes',
        confidence: 1,
        summary: 'Compétence directement présente dans la connaissance privée du candidat.',
        evidence: this.shortEvidence(direct)
      };
    }

    const partial = evidenceStrings
      .map((value) => ({ value, overlap: this.overlap(tokens, this.tokens(value)) }))
      .filter((item) => item.overlap >= 0.5 && item.overlap > 0)
      .sort((left, right) => right.overlap - left.overlap);
    if (partial.length) {
      return {
        requirement,
        decision: 'partial',
        confidence: Math.min(0.9, partial[0].overlap),
        summary: 'Compétence reliée à des connaissances ou expériences transférables, sans équivalence exacte.',
        evidence: this.shortEvidence(partial.map((item) => item.value))
      };
    }

    return {
      requirement,
      decision: 'no_evidence',
      confidence: 0,
      summary: 'Aucune preuve de cette compétence dans la connaissance privée actuelle.',
      evidence: []
    };
  }

  private profileScore(decisions: CvAgentCompetencyDecision[]): number {
    if (!decisions.length) return 50;
    const weights: Record<string, number> = {
      yes: 1,
      partial: 0.5,
      no_evidence: 0,
      unknown: 0,
      contradictory: 0,
      rejected: 0
    };
    return Math.round(
      100 * decisions.reduce((sum, item) => sum + (weights[item.decision] || 0), 0) / decisions.length
    );
  }

  private criteriaScore(criteria: JsonRecord, text: string): number {
    let score = 0;
    if (this.containsAny(text, this.strings(criteria.acceptedRoles))) score += 45;
    if (this.containsAny(text, this.strings(criteria.highPriorityDomains))) score += 45;
    if (!this.containsAny(text, this.strings(criteria.deprioritize))) score += 10;
    return Math.min(score, 100);
  }

  private geographyScore(criteria: JsonRecord, text: string): number {
    const geography = this.record(criteria.geography);
    if (this.containsAny(text, this.strings(geography.preferredLocations))) return 100;
    if (this.containsAny(text, this.strings(geography.secondaryLocations))) return 70;
    const primary = typeof geography.primaryArea === 'string' ? [geography.primaryArea] : [];
    return this.containsAny(text, primary) ? 90 : 40;
  }

  private matchLevel(score: number): string {
    if (score >= 80) return 'très bon match';
    if (score >= 65) return 'bon match';
    if (score >= 50) return 'match possible avec écarts';
    return 'match faible';
  }

  private verdict(score: number): string {
    if (score >= 75) return 'Candidature prioritaire : le profil et les critères personnels sont fortement alignés.';
    if (score >= 55) return 'Candidature pertinente sous réserve de traiter clairement les écarts identifiés.';
    return 'Candidature peu prioritaire au regard du profil, des critères personnels et de la géographie.';
  }

  private shortEvidence(values: string[]): string[] {
    return this.unique(values)
      .sort((left, right) => left.length - right.length)
      .slice(0, 3)
      .map((value) => value.slice(0, 320));
  }

  private overlap(left: Set<string>, right: Set<string>): number {
    if (!left.size) return 0;
    let common = 0;
    for (const token of left) if (right.has(token)) common += 1;
    return common / left.size;
  }

  private tokens(value: string): Set<string> {
    const ignored = new Set(['avec', 'dans', 'pour', 'des', 'les', 'une', 'the', 'and', 'with']);
    return new Set(
      (this.normalize(value).match(/[a-z0-9+#.-]{2,}/g) || []).filter((token) => !ignored.has(token))
    );
  }

  private containsAny(text: string, values: string[]): boolean {
    const normalized = this.normalize(text);
    return values.some((value) => normalized.includes(this.normalize(value)));
  }

  private normalize(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  private withoutPrivateKnowledge(profile: JsonRecord): JsonRecord {
    const { privateKnowledge: _privateKnowledge, ...publicProfile } = profile;
    return publicProfile;
  }

  private strings(value: unknown): string[] {
    if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
    if (Array.isArray(value)) return value.flatMap((item) => this.strings(item));
    if (value && typeof value === 'object') {
      return Object.values(value as JsonRecord).flatMap((item) => this.strings(item));
    }
    return [];
  }

  private record(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as JsonRecord
      : {};
  }

  private unique(values: string[]): string[] {
    return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  }

  private number(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }
}
