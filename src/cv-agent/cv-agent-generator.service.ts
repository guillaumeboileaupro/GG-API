import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { CvAgentProviderService } from './cv-agent-provider.service';
import {
  CvAgentAnalysis,
  CvAgentExperience,
  CvAgentQuestion,
  CvAgentTargetedCv
} from './schemas/cv-application.schema';
import { CvAgentChatMessage } from './schemas/cv-agent-session.schema';

type JsonRecord = Record<string, unknown>;

type GroundedExperience = {
  sourceId: string;
  company: string;
  role: string;
  startDate: string;
  endDate: string | null;
  location: string;
  bullets: string[];
  description: string;
};

type GroundedContext = {
  profile: JsonRecord;
  experiences: GroundedExperience[];
};

export type CvAgentAnswer = {
  questionId?: number;
  question: string;
  answer: string;
};

export type CvAgentAnalysisResult = {
  selector: string;
  analysis: CvAgentAnalysis;
  targetedCv: CvAgentTargetedCv;
  questions: CvAgentQuestion[];
};

export type CvAgentDraftExperience = {
  sourceId: string;
  context: string;
  objective: string;
  bullets: string[];
};

export type CvAgentDraftProject = {
  sourceId: string;
  title: string;
  description: string;
  role: string;
  skills: string;
};

export type CvAgentSkillGroup = {
  title: string;
  skills: string[];
};

export type CvAgentDraft = {
  cv: {
    tagline: string;
    profileSummary: string;
    profilePositioning: string;
    profileBullets: string[];
    targetRoleFit: string[];
    experiences: CvAgentDraftExperience[];
    projects: CvAgentDraftProject[];
    skillGroups: CvAgentSkillGroup[];
  };
  coverLetterBody: string;
};

export type CvAgentGenerationResult = {
  selector: string;
  analysis: CvAgentAnalysis;
  targetedCv: CvAgentTargetedCv;
  questions: CvAgentQuestion[];
  draft: CvAgentDraft;
};

const AGENT_RULES = [
  'Tu es l’agent CV personnel de Guillaume Boileau.',
  'Tu utilises uniquement le profil fourni, la conversation et les réponses explicites.',
  'Une exigence d’offre ne devient jamais une compétence du candidat.',
  'Tu n’inventes aucune expérience, entreprise, date, compétence, formation, responsabilité, métrique ou résultat.',
  'Chaque expérience et projet doit référencer un sourceId fourni.',
  'Tu exploites tout le parcours pertinent et tu évites la survente.',
  'Le contenu destiné aux documents reste du texte brut sans commande LaTeX ni Markdown.',
  'Si un template CV ou lettre existe, ne reconstruis jamais le document depuis zéro : pars de la base validée, préserve la structure et ne modifie que les blocs nécessaires.',
  'Ne supprime jamais une section, une expérience, une formation, un projet ou un groupe de compétences sans instruction explicite.',
  'Le CV complet doit conserver au minimum : en-tête, profil, expériences, formation, langues, projets et compétences clés ; la formation continue reste conservée quand elle existe.',
  'Le profil doit être court, factuel, adapté au poste, sans répéter toute la section compétences, et doit expliciter honnêtement les limites des domaines transférables.',
  'Pour VEV, valorise seulement les faits pertinents : TypeScript, Angular, Node.js, services web/backend, support applicatif, analyse de logs, Sentry, Grafana, OpenSearch, diagnostic, flux opérationnels, outils IA pour logs et documentation.',
  'Ne transforme jamais VEV en expérience radar, FPGA, traitement du signal ou data science avancée.',
  'Pour CNES, valorise CATpyLISA, architecture de code, architecture de traitement, Python, ingestion, configuration, transformation, comparaison, validation, restitution, modules, interfaces, workflows reproductibles, critères d’acceptation, analyse d’écarts, standardisation, coordination internationale et Linux/HPC.',
  'Pour 2023-2025, garde CNES comme employeur lorsque le CV cible cette expérience.',
  'Pour Universiteit Antwerpen, valorise données capteurs, séries temporelles, multicanal, FFT, PSD, CSD, cohérence, corrélations, bruit, modèles de bruit, impact design, performance instrumentale, HTCondor/HPC et animation BELGRAV.',
  'Pour ARTEMIS/doctorat, valorise traitement du signal, signaux faibles, séparation de composantes, estimation, bruit, MCMC, Fisher, vraisemblance, simulation, validation et études de sensibilité.',
  'Les projets standards sont CATpyLISA, analyse multicapteurs/modèles de bruit, et détection/séparation de signaux faibles ; ne crée pas de projet fictif.',
  'Distingue expérience directe, compétence forte, compétence transférable, connaissance intermédiaire et non pratiqué.',
  'Pour radar/FPGA, formule prudemment en termes d’applications, contraintes d’implémentation, débit, latence, parallélisation, architecture pipeline et performance computationnelle.',
  'N’écris jamais : expert FPGA, développeur VHDL/Verilog, expert radar, expérience FPGA, architecture FPGA complète, expert IA, expert deep learning, architecte LLM, MLOps senior ou IA en production à grande échelle sans validation explicite.',
  'Les compétences IA validées quand pertinentes sont : Machine Learning, scikit-learn, validation de modèles, métriques, pipelines Python, classification, analyse de logs, outils IA, LLM, Agentic AI, MCP et chatbots.',
  'Les lettres doivent rester courtes, trois paragraphes maximum, orientées besoins du poste, sans survente, sans style universitaire et sans répéter tout le CV.',
  'Avant de finaliser un brouillon, vérifie la cohérence entre titre, profil, expériences, projets et compétences, l’absence de mensonge, l’absence de compétence inventée, le niveau C/C++, la prudence radar/FPGA, l’IA seulement si pertinente et l’absence de répétitions excessives.'
].join(' ');

const ANALYSIS_SCHEMA: JsonRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['analysis', 'targetedCv', 'questions'],
  properties: {
    analysis: {
      type: 'object',
      additionalProperties: false,
      required: ['keywords', 'requiredSkills', 'strengths', 'gaps', 'recommendations'],
      properties: {
        keywords: { type: 'array', items: { type: 'string' } },
        requiredSkills: { type: 'array', items: { type: 'string' } },
        strengths: { type: 'array', items: { type: 'string' } },
        gaps: { type: 'array', items: { type: 'string' } },
        recommendations: { type: 'array', items: { type: 'string' } }
      }
    },
    targetedCv: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'summary', 'skills', 'experiences'],
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        skills: { type: 'array', items: { type: 'string' } },
        experiences: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['sourceId', 'bullets'],
            properties: {
              sourceId: { type: 'string' },
              bullets: { type: 'array', items: { type: 'string' } }
            }
          }
        }
      }
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'rationale', 'requirement'],
        properties: {
          question: { type: 'string' },
          rationale: { type: 'string' },
          requirement: { type: 'string' }
        }
      }
    }
  }
};

const DRAFT_SCHEMA: JsonRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['cv', 'coverLetterBody'],
  properties: {
    cv: {
      type: 'object',
      additionalProperties: false,
      required: ['tagline', 'profileSummary', 'profilePositioning', 'profileBullets', 'targetRoleFit', 'experiences', 'projects', 'skillGroups'],
      properties: {
        tagline: { type: 'string' },
        profileSummary: { type: 'string' },
        profilePositioning: { type: 'string' },
        profileBullets: { type: 'array', minItems: 4, maxItems: 6, items: { type: 'string' } },
        targetRoleFit: { type: 'array', minItems: 4, maxItems: 6, items: { type: 'string' } },
        experiences: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['sourceId', 'context', 'objective', 'bullets'],
            properties: {
              sourceId: { type: 'string' },
              context: { type: 'string' },
              objective: { type: 'string' },
              bullets: { type: 'array', minItems: 4, maxItems: 6, items: { type: 'string' } }
            }
          }
        },
        projects: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['sourceId', 'title', 'description', 'role', 'skills'],
            properties: {
              sourceId: { type: 'string' },
              title: { type: 'string' },
              description: { type: 'string' },
              role: { type: 'string' },
              skills: { type: 'string' }
            }
          }
        },
        skillGroups: {
          type: 'array',
          minItems: 5,
          maxItems: 8,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['title', 'skills'],
            properties: {
              title: { type: 'string' },
              skills: { type: 'array', minItems: 5, maxItems: 18, items: { type: 'string' } }
            }
          }
        }
      }
    },
    coverLetterBody: { type: 'string' }
  }
};

const FACT_CHECK_SCHEMA: JsonRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['valid', 'issues', 'correctedDraft'],
  properties: {
    valid: { type: 'boolean' },
    issues: { type: 'array', items: { type: 'string' } },
    correctedDraft: DRAFT_SCHEMA
  }
};

const CHAT_SCHEMA: JsonRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['answer'],
  properties: { answer: { type: 'string' } }
};

const PUBLIC_PROFILE_SCHEMA: JsonRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'profile'],
  properties: {
    summary: { type: 'string' },
    profile: { type: 'object' }
  }
};

@Injectable()
export class CvAgentGeneratorService {
  constructor(private readonly provider: CvAgentProviderService) {}

  models() {
    return this.provider.models();
  }

  async chat(input: { profile: JsonRecord; messages: CvAgentChatMessage[]; selector?: string }): Promise<{ answer: string; selector: string }> {
    const result = await this.provider.parseStructured<JsonRecord>({
      selector: input.selector,
      schemaName: 'cv_agent_chat',
      schema: CHAT_SCHEMA,
      system: `${AGENT_RULES} Réponds directement à la dernière intervention en tenant compte de tout l’historique.`,
      value: { profile: input.profile, conversation: input.messages }
    });
    const answer = this.asString(result.payload.answer);
    if (!answer) throw new ServiceUnavailableException('cv_agent_answer_invalid');
    this.ensurePlainText(answer, 'answer');
    return { answer, selector: result.selector };
  }

  async analyze(input: {
    profile: JsonRecord;
    messages: CvAgentChatMessage[];
    company: string;
    role: string;
    offerText: string;
    answers: CvAgentAnswer[];
    selector?: string;
  }): Promise<CvAgentAnalysisResult> {
    const context = this.groundedContext(input.profile);
    const result = await this.provider.parseStructured<JsonRecord>({
      selector: input.selector,
      schemaName: 'cv_agent_analysis',
      schema: ANALYSIS_SCHEMA,
      system: [
        AGENT_RULES,
        'Analyse honnêtement le match avec l’offre.',
        'Les questions doivent être rares et uniquement porter sur une information absente dont la réponse pourrait modifier le positionnement.',
        'Ne pose pas une question déjà résolue par le profil, la conversation ou les réponses précédentes.',
        'Pour les expériences de l’aperçu, utilise exclusivement les sourceId fournis.'
      ].join(' '),
      value: {
        company: input.company,
        role: input.role,
        offerText: input.offerText,
        profile: context.profile,
        allExperiences: context.experiences,
        conversation: input.messages,
        previousAnswers: input.answers
      }
    });
    return this.normalizeAnalysis(result.payload, context, input.role, result.selector);
  }

  async generate(input: {
    profile: JsonRecord;
    messages: CvAgentChatMessage[];
    company: string;
    role: string;
    offerText: string;
    answers: CvAgentAnswer[];
    analysis: CvAgentAnalysis;
    cvLang: 'fr' | 'en';
    includeLetter: boolean;
    letterLang: 'fr' | 'en';
    selector?: string;
    revisionInstruction?: string;
    previousDraft?: CvAgentDraft;
  }): Promise<CvAgentGenerationResult> {
    const context = this.groundedContext(input.profile);
    const draftResult = await this.provider.parseStructured<JsonRecord>({
      selector: input.selector,
      schemaName: 'cv_agent_application_draft',
      schema: DRAFT_SCHEMA,
      system: [
        AGENT_RULES,
        'Rédige un brouillon ciblé structuré pour le renderer AltaCV déterministe.',
        'Le CV doit tenir sur deux pages maximum.',
        'Chaque expérience contient 4 à 6 puces et référence uniquement un sourceId fourni.',
        'Le profil et Target Role Fit contiennent chacun 4 à 6 puces.',
        'Le CV contient 2 à 4 projets liés à des sourceId existants et 5 à 8 groupes de compétences.',
        'La lettre reste factuelle et ne répète pas mécaniquement le CV.',
        input.includeLetter ? `Rédige la lettre en ${input.letterLang}.` : 'Laisse coverLetterBody vide.',
        input.revisionInstruction ? `Instruction de révision explicite : ${input.revisionInstruction}` : '',
        'Ne produis jamais de LaTeX : uniquement le contenu JSON demandé.'
      ].filter(Boolean).join(' '),
      value: {
        company: input.company,
        role: input.role,
        offerText: input.offerText,
        cvLanguage: input.cvLang,
        profile: context.profile,
        allExperiences: context.experiences,
        conversation: input.messages,
        answers: input.answers,
        analysis: input.analysis,
        previousDraft: input.previousDraft || null
      }
    });
    const initialDraft = this.normalizeDraft(draftResult.payload, context, input.includeLetter);
    const checkedDraft = await this.factCheck({
      selector: draftResult.selector,
      context,
      company: input.company,
      role: input.role,
      offerText: input.offerText,
      answers: input.answers,
      draft: initialDraft,
      includeLetter: input.includeLetter
    });
    const targetedCv = this.targetedFromDraft(checkedDraft, context, input.role);
    return {
      selector: draftResult.selector,
      analysis: input.analysis,
      targetedCv,
      questions: [],
      draft: checkedDraft
    };
  }

  async proposePublicProfile(input: {
    profile: JsonRecord;
    messages: CvAgentChatMessage[];
    instruction: string;
    selector?: string;
  }): Promise<{ summary: string; profile: JsonRecord; selector: string }> {
    const result = await this.provider.parseStructured<JsonRecord>({
      selector: input.selector,
      schemaName: 'cv_agent_public_profile',
      schema: PUBLIC_PROFILE_SCHEMA,
      system: [
        AGENT_RULES,
        'Prépare une proposition de mise à jour du CV public général.',
        'Conserve exactement la structure du profil fourni.',
        'Modifie uniquement les informations justifiées par la conversation ou l’instruction.',
        'La proposition ne sera appliquée qu’après confirmation humaine explicite.'
      ].join(' '),
      value: { currentProfile: input.profile, conversation: input.messages, instruction: input.instruction }
    });
    const profile = this.asRecord(result.payload.profile);
    const summary = this.asString(result.payload.summary);
    if (!Object.keys(profile).length || !summary) throw new ServiceUnavailableException('cv_agent_public_profile_invalid');
    this.ensurePlainText(summary, 'summary');
    return { profile, summary, selector: result.selector };
  }

  private async factCheck(input: {
    selector: string;
    context: GroundedContext;
    company: string;
    role: string;
    offerText: string;
    answers: CvAgentAnswer[];
    draft: CvAgentDraft;
    includeLetter: boolean;
  }): Promise<CvAgentDraft> {
    const result = await this.provider.parseStructured<JsonRecord>({
      selector: input.selector,
      schemaName: 'cv_agent_fact_check',
      schema: FACT_CHECK_SCHEMA,
      system: [
        AGENT_RULES,
        'Contrôle chaque affirmation du brouillon contre les sources fournies.',
        'Corrige toute invention, exagération ou attribution non démontrée.',
        'La version correctedDraft doit toujours être complète, même si valid vaut true.',
        'Conserve les contraintes de nombre de puces, projets et groupes de compétences.'
      ].join(' '),
      value: {
        company: input.company,
        role: input.role,
        offerText: input.offerText,
        profile: input.context.profile,
        allExperiences: input.context.experiences,
        answers: input.answers,
        draft: input.draft
      }
    });
    const corrected = this.asRecord(result.payload.correctedDraft);
    return this.normalizeDraft(corrected, input.context, input.includeLetter);
  }

  private normalizeAnalysis(value: JsonRecord, context: GroundedContext, fallbackRole: string, selector: string): CvAgentAnalysisResult {
    const analysisValue = this.asRecord(value.analysis);
    const targetedValue = this.asRecord(value.targetedCv);
    const sourceIndex = new Map(context.experiences.map((experience) => [experience.sourceId, experience]));
    const experiences: CvAgentExperience[] = this.asRecordArray(targetedValue.experiences).map((item) => {
      const source = sourceIndex.get(this.asString(item.sourceId));
      if (!source) throw new ServiceUnavailableException('cv_agent_unknown_experience_source');
      const bullets = this.asStringArray(item.bullets);
      bullets.forEach((bullet) => this.ensurePlainText(bullet, 'analysis.experience.bullet'));
      return {
        company: source.company,
        role: source.role,
        startDate: source.startDate,
        endDate: source.endDate,
        location: source.location,
        bullets
      };
    });
    const analysis: CvAgentAnalysis = {
      keywords: this.asStringArray(analysisValue.keywords),
      requiredSkills: this.asStringArray(analysisValue.requiredSkills),
      strengths: this.asStringArray(analysisValue.strengths),
      gaps: this.asStringArray(analysisValue.gaps),
      recommendations: this.asStringArray(analysisValue.recommendations)
    };
    const targetedCv: CvAgentTargetedCv = {
      title: this.asString(targetedValue.title) || fallbackRole,
      summary: this.asString(targetedValue.summary),
      skills: this.asStringArray(targetedValue.skills),
      experiences
    };
    this.ensurePlainContent({ analysis, targetedCv });
    const questions: CvAgentQuestion[] = this.asRecordArray(value.questions)
      .slice(0, 8)
      .map((question, index) => ({
        source: 'llm',
        questionId: index + 1,
        question: this.requiredString(question.question, 'question'),
        rationale: this.requiredString(question.rationale, 'rationale'),
        requirement: this.asString(question.requirement) || undefined
      }));
    return { selector, analysis, targetedCv, questions };
  }

  private normalizeDraft(value: JsonRecord, context: GroundedContext, includeLetter: boolean): CvAgentDraft {
    const cv = this.asRecord(value.cv);
    const sourceIds = new Set(context.experiences.map((experience) => experience.sourceId));
    const experiences = this.asRecordArray(cv.experiences).map((item) => {
      const sourceId = this.requiredString(item.sourceId, 'draft.experience.sourceId');
      if (!sourceIds.has(sourceId)) throw new ServiceUnavailableException('cv_agent_unknown_experience_source');
      return {
        sourceId,
        context: this.requiredString(item.context, 'draft.experience.context'),
        objective: this.requiredString(item.objective, 'draft.experience.objective'),
        bullets: this.boundedStrings(item.bullets, 4, 6, 'draft.experience.bullets')
      };
    });
    if (!experiences.length) throw new ServiceUnavailableException('cv_agent_draft_experiences_missing');
    this.unique(experiences.map((item) => item.sourceId), 'cv_agent_duplicate_experience_source');

    const projects = this.asRecordArray(cv.projects).map((item) => {
      const sourceId = this.requiredString(item.sourceId, 'draft.project.sourceId');
      if (!sourceIds.has(sourceId)) throw new ServiceUnavailableException('cv_agent_unknown_project_source');
      return {
        sourceId,
        title: this.requiredString(item.title, 'draft.project.title'),
        description: this.requiredString(item.description, 'draft.project.description'),
        role: this.requiredString(item.role, 'draft.project.role'),
        skills: this.requiredString(item.skills, 'draft.project.skills')
      };
    });
    if (projects.length < 2 || projects.length > 4) throw new ServiceUnavailableException('cv_agent_project_count_invalid');
    this.unique(projects.map((item) => item.title.toLowerCase()), 'cv_agent_duplicate_project');

    const skillGroups = this.asRecordArray(cv.skillGroups).map((item) => ({
      title: this.requiredString(item.title, 'draft.skillGroup.title'),
      skills: this.boundedStrings(item.skills, 5, 18, 'draft.skillGroup.skills')
    }));
    if (skillGroups.length < 5 || skillGroups.length > 8) throw new ServiceUnavailableException('cv_agent_skill_group_count_invalid');
    this.unique(skillGroups.map((item) => item.title.toLowerCase()), 'cv_agent_duplicate_skill_group');

    const draft: CvAgentDraft = {
      cv: {
        tagline: this.requiredString(cv.tagline, 'draft.tagline'),
        profileSummary: this.requiredString(cv.profileSummary, 'draft.profileSummary'),
        profilePositioning: this.requiredString(cv.profilePositioning, 'draft.profilePositioning'),
        profileBullets: this.boundedStrings(cv.profileBullets, 4, 6, 'draft.profileBullets'),
        targetRoleFit: this.boundedStrings(cv.targetRoleFit, 4, 6, 'draft.targetRoleFit'),
        experiences,
        projects,
        skillGroups
      },
      coverLetterBody: includeLetter ? this.requiredString(value.coverLetterBody, 'draft.coverLetterBody') : ''
    };
    this.ensurePlainContent(draft as unknown as JsonRecord);
    return draft;
  }

  private targetedFromDraft(draft: CvAgentDraft, context: GroundedContext, fallbackRole: string): CvAgentTargetedCv {
    const sourceIndex = new Map(context.experiences.map((experience) => [experience.sourceId, experience]));
    return {
      title: draft.cv.tagline || fallbackRole,
      summary: draft.cv.profileSummary,
      skills: draft.cv.skillGroups.flatMap((group) => group.skills),
      experiences: draft.cv.experiences.map((item) => {
        const source = sourceIndex.get(item.sourceId);
        if (!source) throw new ServiceUnavailableException('cv_agent_unknown_experience_source');
        return {
          company: source.company,
          role: source.role,
          startDate: source.startDate,
          endDate: source.endDate,
          location: source.location,
          bullets: item.bullets
        };
      })
    };
  }

  private groundedContext(profile: JsonRecord): GroundedContext {
    const experiences = this.asRecordArray(profile.experience).map((item, index) => ({
      sourceId: `experience-${index + 1}`,
      company: this.asString(item.company),
      role: this.asString(item.role),
      startDate: this.asString(item.startDate),
      endDate: item.endDate === null ? null : this.asString(item.endDate) || null,
      location: this.asString(item.location),
      bullets: this.asStringArray(item.bullets),
      description: this.asString(item.description)
    })).filter((item) => item.company || item.role);
    return { profile, experiences };
  }

  private ensurePlainContent(value: JsonRecord): void {
    const visit = (item: unknown, path: string): void => {
      if (typeof item === 'string') this.ensurePlainText(item, path);
      else if (Array.isArray(item)) item.forEach((entry, index) => visit(entry, `${path}[${index}]`));
      else if (item && typeof item === 'object') Object.entries(item as JsonRecord).forEach(([key, entry]) => visit(entry, `${path}.${key}`));
    };
    visit(value, 'content');
  }

  private ensurePlainText(value: string, _path: string): void {
    if (/\\(?:documentclass|input|include|write18|openin|openout|begin|end)\b/i.test(value) || /<script\b/i.test(value)) {
      throw new ServiceUnavailableException('cv_agent_model_content_unsafe');
    }
  }

  private requiredString(value: unknown, _path: string): string {
    const normalized = this.asString(value);
    if (!normalized) throw new ServiceUnavailableException('cv_agent_structured_content_invalid');
    this.ensurePlainText(normalized, _path);
    return normalized;
  }

  private boundedStrings(value: unknown, min: number, max: number, path: string): string[] {
    const items = this.asStringArray(value);
    if (items.length < min || items.length > max) throw new ServiceUnavailableException('cv_agent_structured_count_invalid');
    items.forEach((item) => this.ensurePlainText(item, path));
    return items;
  }

  private unique(values: string[], error: string): void {
    if (new Set(values).size !== values.length) throw new ServiceUnavailableException(error);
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

  private asStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.map((item) => this.asString(item)).filter(Boolean) : [];
  }
}
