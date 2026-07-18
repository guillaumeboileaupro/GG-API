import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  CvAgentAnalysis,
  CvAgentExperience,
  CvAgentTargetedCv
} from './schemas/cv-application.schema';
import { CvAgentChatMessage } from './schemas/cv-agent-session.schema';

type JsonRecord = Record<string, unknown>;

type GenerationInput = {
  company: string;
  role: string;
  offerText: string;
  language: string;
  profile: JsonRecord;
  messages: CvAgentChatMessage[];
};

type ChatInput = {
  profile: JsonRecord;
  messages: CvAgentChatMessage[];
};

type PublicProfileInput = {
  profile: JsonRecord;
  messages: CvAgentChatMessage[];
  instruction: string;
};

export type CvAgentGeneration = {
  engine: 'llm';
  model: string;
  analysis: CvAgentAnalysis;
  targetedCv: CvAgentTargetedCv;
  coverLetter: string;
  cvTex: string;
  letterTex: string;
  templateName: string;
};

export type CvAgentPublicProfileProposal = {
  summary: string;
  profile: JsonRecord;
};

type OpenAiCompatibleResponse = {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
};

type ProviderConfig = {
  apiUrl: string;
  apiKey: string;
  model: string;
};

const AGENT_RULES = [
  'Tu es l’agent CV personnel de Guillaume Boileau.',
  'Tu apprends uniquement à partir de ses affirmations et corrections explicites présentes dans la conversation.',
  'Une exigence d’offre ne devient jamais automatiquement une compétence de Guillaume.',
  'Tu n’inventes aucune expérience, compétence, entreprise, date, diplôme, certification, responsabilité ou résultat.',
  'Tu utilises l’ensemble du profil général et de la conversation, sans réduire le parcours à une période particulière.',
  'Tu réponds directement, précisément et sans survente.'
].join(' ');

const ALTACV_RULES = [
  'Le CV doit être un document LaTeX complet et autonome utilisant exactement la classe AltaCV avec \\documentclass{altacv}.',
  'Le template visuel est le template AltaCV que l’agent connaît déjà par les CV historiques de Guillaume.',
  'Conserve sa logique éditoriale : deux pages maximum, expériences en ordre chronologique inverse, contenu dense mais lisible.',
  'Le document doit être autonome : aucun \\input, \\include, fichier image, bibliographie ou ressource externe.',
  'N’utilise aucune commande nécessitant shell-escape.',
  'cvTex contient uniquement le LaTeX complet, sans balise Markdown.'
].join(' ');

@Injectable()
export class CvAgentGeneratorService {
  async chat(input: ChatInput): Promise<{ answer: string; model: string }> {
    const result = await this.callJson(
      [
        AGENT_RULES,
        'Poursuis la conversation en tenant compte de tout l’historique.',
        'Retourne uniquement un JSON strict de la forme {"answer":"..."}.'
      ].join(' '),
      {
        profile: input.profile,
        conversation: input.messages
      }
    );
    const answer = this.asString(result.payload.answer);
    if (!answer) throw new ServiceUnavailableException('cv_agent_answer_invalid');
    return { answer, model: result.model };
  }

  async generate(input: GenerationInput): Promise<CvAgentGeneration> {
    const result = await this.callJson(
      [
        AGENT_RULES,
        ALTACV_RULES,
        'Analyse d’abord honnêtement le match entre Guillaume et l’offre.',
        'Rédige aussi une lettre de motivation adaptée et factuelle.',
        'letterTex doit être un document LaTeX complet et autonome utilisant la classe letter, article ou altacv.',
        'coverLetter contient le texte lisible de la lettre sans commandes LaTeX.',
        'Retourne uniquement un JSON strict avec les clés analysis, targetedCv, coverLetter, cvTex, letterTex et templateName.',
        'analysis contient keywords, requiredSkills, strengths, gaps et recommendations, sous forme de tableaux de chaînes.',
        'targetedCv contient title, summary, skills et experiences.',
        'Chaque expérience contient company, role, startDate, endDate, location et bullets.',
        'templateName doit valoir AltaCV.'
      ].join(' '),
      {
        company: input.company,
        role: input.role,
        language: input.language,
        offerText: input.offerText,
        profile: input.profile,
        conversation: input.messages
      }
    );

    const normalized = this.normalizeGeneratedPayload(result.payload, input);
    if (!normalized) throw new ServiceUnavailableException('cv_agent_generation_invalid');
    return {
      engine: 'llm',
      model: result.model,
      ...normalized
    };
  }

  async proposePublicProfile(input: PublicProfileInput): Promise<CvAgentPublicProfileProposal> {
    const result = await this.callJson(
      [
        AGENT_RULES,
        'Tu prépares une mise à jour du CV public général de Guillaume.',
        'Conserve exactement la structure JSON du profil fourni et modifie uniquement les informations justifiées par la conversation ou l’instruction.',
        'Ne change jamais le style, la structure visuelle ou les routes du site public.',
        'Retourne uniquement un JSON strict avec summary et profile.',
        'summary décrit précisément les modifications proposées.',
        'profile contient le profil général complet après modification.'
      ].join(' '),
      {
        currentProfile: input.profile,
        conversation: input.messages,
        instruction: input.instruction
      }
    );

    const profile = this.asRecord(result.payload.profile);
    const summary = this.asString(result.payload.summary);
    if (!Object.keys(profile).length || !summary) {
      throw new ServiceUnavailableException('cv_agent_public_profile_invalid');
    }
    return { profile, summary };
  }

  private async callJson(system: string, value: JsonRecord): Promise<{ payload: JsonRecord; model: string }> {
    const config = this.providerConfig();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90_000);

    try {
      const response = await fetch(config.apiUrl, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: JSON.stringify(value) }
          ]
        }),
        signal: controller.signal
      });

      if (!response.ok) throw new ServiceUnavailableException('cv_agent_provider_failed');
      const responseBody = (await response.json()) as OpenAiCompatibleResponse;
      const raw = responseBody.choices?.[0]?.message?.content;
      if (!raw) throw new ServiceUnavailableException('cv_agent_provider_empty');
      const parsed = JSON.parse(this.stripCodeFence(raw)) as unknown;
      const payload = this.asRecord(parsed);
      if (!Object.keys(payload).length) throw new ServiceUnavailableException('cv_agent_provider_invalid_json');
      return { payload, model: config.model };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('cv_agent_provider_failed');
    } finally {
      clearTimeout(timeout);
    }
  }

  private providerConfig(): ProviderConfig {
    const apiUrl = (process.env.CV_AGENT_API_URL ?? '').trim();
    const apiKey = (process.env.CV_AGENT_API_KEY ?? '').trim();
    const model = (process.env.CV_AGENT_MODEL ?? '').trim();
    if (!apiUrl || !apiKey || !model) {
      throw new ServiceUnavailableException('cv_agent_provider_not_configured');
    }
    return { apiUrl, apiKey, model };
  }

  private normalizeGeneratedPayload(
    value: JsonRecord,
    input: GenerationInput
  ): Omit<CvAgentGeneration, 'engine' | 'model'> | null {
    const analysis = this.asRecord(value.analysis);
    const targetedCv = this.asRecord(value.targetedCv);
    const cvTex = this.asString(value.cvTex);
    const letterTex = this.asString(value.letterTex);
    const coverLetter = this.asString(value.coverLetter);
    if (!Object.keys(analysis).length || !Object.keys(targetedCv).length) return null;
    if (!/\\documentclass(?:\[[^\]]*\])?\{altacv\}/i.test(cvTex) || !/\\begin\{document\}/.test(cvTex)) return null;
    if (!/\\documentclass/.test(letterTex) || !/\\begin\{document\}/.test(letterTex) || !coverLetter) return null;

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
      coverLetter,
      cvTex,
      letterTex,
      templateName: 'AltaCV'
    };
  }

  private stripCodeFence(value: string): string {
    const trimmed = value.trim();
    const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    return match?.[1]?.trim() || trimmed;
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
    return Array.isArray(value) ? value.map((item) => this.asString(item)).filter(Boolean) : [];
  }
}
