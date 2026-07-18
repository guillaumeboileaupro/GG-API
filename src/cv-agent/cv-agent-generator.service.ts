import { Injectable } from '@nestjs/common';
import {
  CvAgentAnalysis,
  CvAgentEngine,
  CvAgentExperience,
  CvAgentTargetedCv
} from './schemas/cv-application.schema';

type JsonRecord = Record<string, unknown>;

type GenerationInput = {
  company: string;
  role: string;
  offerText: string;
  language: string;
  profile: JsonRecord;
};

export type CvAgentGeneration = {
  engine: CvAgentEngine;
  model: string;
  analysis: CvAgentAnalysis;
  targetedCv: CvAgentTargetedCv;
  coverLetter: string;
};

type OpenAiCompatibleResponse = {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
};

const STOP_WORDS = new Set([
  'avec', 'avoir', 'dans', 'des', 'elle', 'elles', 'entre', 'etre', 'faire', 'leur', 'leurs', 'mais', 'nous',
  'pour', 'plus', 'sans', 'sera', 'sont', 'sur', 'une', 'vous', 'votre', 'vos', 'aux', 'ces', 'cette', 'comme',
  'dont', 'ainsi', 'tout', 'tous', 'toutes', 'the', 'and', 'for', 'from', 'into', 'our', 'that', 'this', 'with',
  'your', 'you', 'are', 'will', 'job', 'role', 'position', 'candidate', 'experience', 'experiences', 'mission',
  'missions', 'poste', 'profil', 'recherche', 'requis', 'required', 'skills', 'competences'
]);

@Injectable()
export class CvAgentGeneratorService {
  async generate(input: GenerationInput): Promise<CvAgentGeneration> {
    const apiUrl = (process.env.CV_AGENT_API_URL ?? '').trim();
    const apiKey = (process.env.CV_AGENT_API_KEY ?? '').trim();
    const model = (process.env.CV_AGENT_MODEL ?? '').trim();

    if (apiUrl && apiKey && model) {
      const remote = await this.generateWithLlm(input, { apiUrl, apiKey, model });
      if (remote) return remote;
    }

    return this.generateLocally(input);
  }

  private async generateWithLlm(
    input: GenerationInput,
    config: { apiUrl: string; apiKey: string; model: string }
  ): Promise<CvAgentGeneration | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45_000);

    try {
      const response = await fetch(config.apiUrl, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: [
                'Tu es un assistant de candidature.',
                'Tu adaptes un CV à une offre sans inventer de compétence, de poste, de diplôme, de date ou de résultat.',
                'Retourne uniquement un objet JSON valide avec les clés analysis, targetedCv et coverLetter.',
                'analysis contient keywords, requiredSkills, strengths, gaps et recommendations, tous sous forme de tableaux de chaînes.',
                'targetedCv contient title, summary, skills et experiences.',
                'Chaque expérience contient company, role, startDate, endDate, location et bullets.',
                'Le CV général public ne doit jamais être modifié.'
              ].join(' ')
            },
            {
              role: 'user',
              content: JSON.stringify({
                company: input.company,
                role: input.role,
                language: input.language,
                offerText: input.offerText,
                profile: input.profile
              })
            }
          ]
        }),
        signal: controller.signal
      });

      if (!response.ok) return null;
      const payload = (await response.json()) as OpenAiCompatibleResponse;
      const raw = payload.choices?.[0]?.message?.content;
      if (!raw) return null;

      const parsed = JSON.parse(raw) as unknown;
      const normalized = this.normalizeGeneratedPayload(parsed, input);
      if (!normalized) return null;

      return {
        engine: 'llm',
        model: config.model,
        ...normalized
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  private generateLocally(input: GenerationInput): CvAgentGeneration {
    const keywords = this.extractKeywords(input.offerText, 18);
    const profileText = this.normalize(JSON.stringify(input.profile));
    const requiredSkills = keywords.slice(0, 12);
    const experiences = this.selectExperiences(input.profile, keywords);
    const skills = this.selectSkills(input.profile, keywords);
    const gaps = requiredSkills.filter((skill) => !profileText.includes(this.normalize(skill))).slice(0, 6);

    const strengths = [
      ...skills.slice(0, 6).map((skill) => `Compétence pertinente : ${skill}`),
      ...experiences.slice(0, 3).map((experience) => `${experience.role} — ${experience.company}`)
    ].slice(0, 8);

    const recommendations = [
      'Conserver uniquement les expériences directement liées aux besoins de l’offre.',
      'Reprendre les mots-clés exacts de l’offre lorsqu’ils correspondent à une expérience réelle.',
      'Quantifier les résultats seulement lorsqu’une valeur vérifiable existe.',
      ...gaps.map((gap) => `Ne pas revendiquer « ${gap} » sans preuve dans le profil source.`)
    ].slice(0, 10);

    const summary = this.profileSummary(input.profile);
    const targetedSummary = [
      `${input.role} ciblé pour ${input.company}.`,
      summary,
      skills.length ? `Compétences mises en avant : ${skills.slice(0, 8).join(', ')}.` : ''
    ]
      .filter(Boolean)
      .join(' ');

    return {
      engine: 'local',
      model: '',
      analysis: {
        keywords,
        requiredSkills,
        strengths,
        gaps,
        recommendations
      },
      targetedCv: {
        title: input.role,
        summary: targetedSummary,
        skills,
        experiences
      },
      coverLetter: this.buildCoverLetter(input, targetedSummary, strengths)
    };
  }

  private normalizeGeneratedPayload(
    value: unknown,
    input: GenerationInput
  ): Pick<CvAgentGeneration, 'analysis' | 'targetedCv' | 'coverLetter'> | null {
    const root = this.asRecord(value);
    const analysis = this.asRecord(root.analysis);
    const targetedCv = this.asRecord(root.targetedCv);
    if (!Object.keys(analysis).length || !Object.keys(targetedCv).length) return null;

    const experiences = this.asRecordArray(targetedCv.experiences).map((experience) => ({
      company: this.asString(experience.company),
      role: this.asString(experience.role),
      startDate: this.optionalString(experience.startDate),
      endDate: this.optionalString(experience.endDate),
      location: this.optionalString(experience.location),
      bullets: this.asStringArray(experience.bullets)
    }));

    return {
      analysis: {
        keywords: this.asStringArray(analysis.keywords),
        requiredSkills: this.asStringArray(analysis.requiredSkills),
        strengths: this.asStringArray(analysis.strengths),
        gaps: this.asStringArray(analysis.gaps),
        recommendations: this.asStringArray(analysis.recommendations)
      },
      targetedCv: {
        title: this.asString(targetedCv.title) || input.role,
        summary: this.asString(targetedCv.summary),
        skills: this.asStringArray(targetedCv.skills),
        experiences
      },
      coverLetter: this.asString(root.coverLetter)
    };
  }

  private selectExperiences(profile: JsonRecord, keywords: string[]): CvAgentExperience[] {
    const records = this.asRecordArray(profile.experience);
    const ranked = records
      .map((experience) => {
        const bullets = this.asStringArray(experience.bullets);
        const corpus = this.normalize(
          [
            this.asString(experience.company),
            this.asString(experience.role),
            this.asString(experience.location),
            this.asString(experience.description),
            ...bullets
          ].join(' ')
        );
        const score = keywords.reduce((total, keyword) => total + (corpus.includes(this.normalize(keyword)) ? 1 : 0), 0);
        return { experience, bullets, score };
      })
      .sort((left, right) => right.score - left.score)
      .slice(0, 5);

    return ranked.map(({ experience, bullets }) => ({
      company: this.asString(experience.company),
      role: this.asString(experience.role),
      startDate: this.optionalString(experience.startDate),
      endDate: this.optionalString(experience.endDate),
      location: this.optionalString(experience.location),
      bullets: bullets.length ? bullets : this.descriptionToBullets(this.asString(experience.description))
    }));
  }

  private selectSkills(profile: JsonRecord, keywords: string[]): string[] {
    const skills = this.asRecord(profile.skills);
    const values = [
      ...this.asStringArray(skills.languages),
      ...this.asStringArray(skills.programming),
      ...this.asStringArray(skills.tools)
    ];
    const unique = Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
    const selected = unique.filter((skill) => {
      const normalized = this.normalize(skill);
      return keywords.some((keyword) => normalized.includes(this.normalize(keyword)) || this.normalize(keyword).includes(normalized));
    });
    return (selected.length ? selected : unique).slice(0, 16);
  }

  private profileSummary(profile: JsonRecord): string {
    const identity = this.asRecord(profile.identity);
    return this.asString(identity.summary);
  }

  private buildCoverLetter(input: GenerationInput, summary: string, strengths: string[]): string {
    const greeting = input.language.toLowerCase().startsWith('en') ? 'Dear Hiring Team,' : 'Madame, Monsieur,';
    const closing = input.language.toLowerCase().startsWith('en')
      ? 'I would be pleased to discuss how this experience can support your team.'
      : 'Je serais heureux d’échanger sur la manière dont cette expérience peut répondre à vos besoins.';
    const strengthText = strengths.length ? strengths.slice(0, 4).join(' ; ') : 'mon parcours et mes compétences techniques';

    return [
      greeting,
      '',
      `Je vous adresse ma candidature au poste de ${input.role} au sein de ${input.company}.`,
      summary,
      `Les éléments les plus directement pertinents sont : ${strengthText}.`,
      closing,
      '',
      'Cordialement,'
    ].join('\n');
  }

  private extractKeywords(text: string, limit: number): string[] {
    const counts = new Map<string, number>();
    for (const word of this.normalize(text).split(/[^a-z0-9+#.]+/g)) {
      if (word.length < 3 || STOP_WORDS.has(word) || /^\d+$/.test(word)) continue;
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, limit)
      .map(([word]) => word);
  }

  private descriptionToBullets(description: string): string[] {
    return description
      .split(/\n|[•·]/g)
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, 6);
  }

  private normalize(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  private asRecord(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
  }

  private asRecordArray(value: unknown): JsonRecord[] {
    return Array.isArray(value) ? value.map((item) => this.asRecord(item)).filter((item) => Object.keys(item).length > 0) : [];
  }

  private asString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private optionalString(value: unknown): string | undefined {
    const normalized = this.asString(value);
    return normalized || undefined;
  }

  private asStringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.map((item) => this.asString(item)).filter(Boolean)
      : [];
  }
}
