import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CvService } from '../cv/cv.service';
import {
  AnalyzeCvApplicationDto,
  AnswerCvApplicationDto,
  ChatCvAgentDto,
  GenerateCvApplicationDto,
  ProposePublicCvProfileDto,
  ReviseCvApplicationDto,
  UpdateCvApplicationDto
} from './dto/cv-application.dto';
import {
  CvAgentAnswer,
  CvAgentDraft,
  CvAgentGeneratorService
} from './cv-agent-generator.service';
import { CvAgentKnowledgeContext, CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentDocumentKind, CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvApplication, CvApplicationDocument } from './schemas/cv-application.schema';
import {
  CvAgentChatMessage,
  CvAgentSession,
  CvAgentSessionDocument
} from './schemas/cv-agent-session.schema';

type JsonRecord = Record<string, unknown>;

@Injectable()
export class CvAgentService {
  constructor(
    @InjectModel(CvApplication.name)
    private readonly applications: Model<CvApplicationDocument>,
    @InjectModel(CvAgentSession.name)
    private readonly sessions: Model<CvAgentSessionDocument>,
    private readonly cvService: CvService,
    private readonly generator: CvAgentGeneratorService,
    private readonly renderer: CvAgentRendererService,
    private readonly latex: CvAgentLatexService,
    private readonly knowledge: CvAgentKnowledgeService
  ) {}

  models() {
    return this.generator.models();
  }

  async knowledgeSummary(userId: string) {
    return this.knowledge.summary(userId);
  }

  async reimportKnowledge(userId: string) {
    await this.knowledge.reimport(userId);
    return this.knowledge.summary(userId);
  }

  async list(userId: string) {
    await this.knowledge.assertOwner(userId);
    const documents = await this.applications.find({ userId: this.objectId(userId) }).sort({ updatedAt: -1 }).exec();
    return documents.map((document) => this.serialize(document));
  }

  async get(userId: string, id: string) {
    return this.serialize(await this.findOwned(userId, id));
  }

  async getSession(userId: string) {
    await this.knowledge.ensure(userId);
    return this.serializeSession(await this.sessionDocument(userId));
  }

  async chat(userId: string, input: ChatCvAgentDto) {
    const message = input.message.trim();
    const [session, profile] = await Promise.all([
      this.sessionDocument(userId),
      this.profile(userId, message)
    ]);
    const userMessage: CvAgentChatMessage = {
      role: 'user',
      content: message,
      createdAt: new Date().toISOString()
    };
    const history = [...(session.messages || []), userMessage].slice(-100);

    const reply = await this.generator.chat({
      profile,
      messages: history,
      selector: input.selector?.trim()
    });

    const assistantMessage: CvAgentChatMessage = {
      role: 'assistant',
      content: reply.answer,
      createdAt: new Date().toISOString()
    };
    session.messages = [...history, assistantMessage].slice(-100);
    session.markModified('messages');
    await session.save();
    return this.serializeSession(session);
  }

  async clearSession(userId: string) {
    await this.knowledge.assertOwner(userId);
    const session = await this.sessionDocument(userId);
    session.messages = [];
    session.pendingPublicProfile = null;
    session.pendingPublicProfileSummary = '';
    session.markModified('messages');
    session.markModified('pendingPublicProfile');
    await session.save();
    return this.serializeSession(session);
  }

  async analyze(userId: string, input: AnalyzeCvApplicationDto) {
    const query = `${input.company}\n${input.role}\n${input.offerText}`;
    const [profile, session, privateKnowledge] = await Promise.all([
      this.profile(userId, query),
      this.sessionDocument(userId),
      this.knowledge.context(userId, query)
    ]);
    const result = await this.generator.analyze({
      profile,
      messages: session.messages || [],
      company: input.company.trim(),
      role: input.role.trim(),
      offerText: input.offerText.trim(),
      answers: [],
      selector: input.selector?.trim()
    });
    const document = await this.applications.create({
      userId: this.objectId(userId),
      agentRunId: randomUUID(),
      company: input.company.trim(),
      role: input.role.trim(),
      offerUrl: input.offerUrl?.trim() || '',
      offerText: input.offerText.trim(),
      cvLang: input.cvLang || 'fr',
      letterLang: input.letterLang || 'fr',
      includeLetter: input.includeLetter ?? true,
      selector: result.selector,
      variant: input.variant?.trim() || 'auto',
      status: 'draft',
      llmModel: result.selector,
      analysis: result.analysis,
      targetedCv: result.targetedCv,
      questions: result.questions,
      coverLetter: '',
      cvTex: '',
      letterTex: '',
      templateName: 'AltaCV',
      cvDownloadReady: false,
      letterDownloadReady: false,
      agentSnapshot: {
        answers: [],
        draft: null,
        knowledgeDigest: privateKnowledge.sourceDigest,
        editorialReferences: this.referenceSnapshot(privateKnowledge),
        density: null
      },
      notes: ''
    });
    return this.serialize(document);
  }

  async answer(userId: string, id: string, input: AnswerCvApplicationDto) {
    const document = await this.findOwned(userId, id);
    const query = `${document.company}\n${document.role}\n${document.offerText}`;
    const [profile, session, privateKnowledge] = await Promise.all([
      this.profile(userId, query),
      this.sessionDocument(userId),
      this.knowledge.context(userId, query)
    ]);
    const snapshot = this.asRecord(document.agentSnapshot);
    const answers = this.mergeAnswers(
      this.asAnswers(snapshot.answers),
      input.answers.map((item) => ({
        questionId: item.questionId,
        question: item.question.trim(),
        answer: item.answer.trim()
      }))
    );
    const result = await this.generator.analyze({
      profile,
      messages: session.messages || [],
      company: document.company,
      role: document.role,
      offerText: document.offerText,
      answers,
      selector: input.selector?.trim() || document.selector
    });
    document.selector = result.selector;
    document.llmModel = result.selector;
    document.analysis = result.analysis;
    document.targetedCv = result.targetedCv;
    document.questions = result.questions;
    document.coverLetter = '';
    document.cvTex = '';
    document.letterTex = '';
    document.cvDownloadReady = false;
    document.letterDownloadReady = false;
    document.status = 'draft';
    document.agentSnapshot = {
      ...snapshot,
      answers,
      draft: null,
      knowledgeDigest: privateKnowledge.sourceDigest,
      editorialReferences: this.referenceSnapshot(privateKnowledge),
      density: null
    };
    this.markGeneratedFields(document);
    await document.save();
    return this.serialize(document);
  }

  async generate(userId: string, id: string, input: GenerateCvApplicationDto) {
    const document = await this.findOwned(userId, id);
    return this.generateDocument(userId, document, {
      selector: input.selector?.trim(),
      cvLang: input.cvLang,
      includeLetter: input.includeLetter,
      letterLang: input.letterLang
    });
  }

  async revise(userId: string, id: string, input: ReviseCvApplicationDto) {
    const document = await this.findOwned(userId, id);
    return this.generateDocument(userId, document, {
      selector: input.selector?.trim(),
      cvLang: input.cvLang,
      includeLetter: input.includeLetter,
      letterLang: input.letterLang,
      revisionInstruction: input.instruction.trim()
    });
  }

  async download(userId: string, id: string, kind: CvAgentDocumentKind) {
    const document = await this.findOwned(userId, id);
    const tex = kind === 'cv' ? document.cvTex : document.letterTex;
    if (!tex) throw new BadRequestException('cv_agent_document_not_generated');
    const suffix = kind === 'cv' ? 'CV' : 'lettre';
    return {
      buffer: await this.latex.compile(tex, kind),
      filename: `${this.slug(document.company)}-${this.slug(document.role)}-${suffix}.pdf`
    };
  }

  async downloadSource(userId: string, id: string, kind: CvAgentDocumentKind) {
    const document = await this.findOwned(userId, id);
    const tex = kind === 'cv' ? document.cvTex : document.letterTex;
    if (!tex) throw new BadRequestException('cv_agent_document_not_generated');
    const suffix = kind === 'cv' ? 'CV' : 'lettre';
    return {
      buffer: Buffer.from(tex, 'utf8'),
      filename: `${this.slug(document.company)}-${this.slug(document.role)}-${suffix}.tex`
    };
  }

  async proposePublicProfile(userId: string, input: ProposePublicCvProfileDto) {
    const session = await this.sessionDocument(userId);
    const instruction = input.instruction?.trim() || '';
    if (!instruction && !(session.messages || []).length) {
      throw new BadRequestException('cv_agent_public_profile_context_required');
    }
    const proposal = await this.generator.proposePublicProfile({
      profile: await this.profile(userId, instruction),
      messages: session.messages || [],
      instruction,
      selector: input.selector?.trim()
    });
    session.pendingPublicProfile = proposal.profile;
    session.pendingPublicProfileSummary = proposal.summary;
    session.markModified('pendingPublicProfile');
    await session.save();
    return this.serializeSession(session);
  }

  async applyPublicProfile(userId: string) {
    const session = await this.sessionDocument(userId);
    const profile = session.pendingPublicProfile;
    if (!profile || !Object.keys(profile).length) {
      throw new BadRequestException('cv_agent_public_profile_proposal_missing');
    }
    const result = await this.cvService.saveHelperProfile(userId, profile);
    session.pendingPublicProfile = null;
    session.pendingPublicProfileSummary = '';
    session.markModified('pendingPublicProfile');
    await session.save();
    return { ok: true as const, profile: result };
  }

  async update(userId: string, id: string, input: UpdateCvApplicationDto) {
    const document = await this.findOwned(userId, id);
    if (input.status) document.status = input.status;
    if (input.notes !== undefined) document.notes = input.notes.trim();
    await document.save();
    return this.serialize(document);
  }

  async remove(userId: string, id: string) {
    const document = await this.findOwned(userId, id);
    await document.deleteOne();
    return { ok: true } as const;
  }

  private async generateDocument(
    userId: string,
    document: CvApplicationDocument,
    options: {
      selector?: string;
      cvLang?: 'fr' | 'en';
      includeLetter?: boolean;
      letterLang?: 'fr' | 'en';
      revisionInstruction?: string;
    }
  ) {
    const query = `${document.company}\n${document.role}\n${document.offerText}`;
    const [profile, session, privateKnowledge] = await Promise.all([
      this.profile(userId, query),
      this.sessionDocument(userId),
      this.knowledge.context(userId, query)
    ]);
    const snapshot = this.asRecord(document.agentSnapshot);
    const answers = this.asAnswers(snapshot.answers);
    const cvLang = options.cvLang || (document.cvLang as 'fr' | 'en') || 'fr';
    const letterLang = options.letterLang || (document.letterLang as 'fr' | 'en') || 'fr';
    const includeLetter = options.includeLetter ?? document.includeLetter;
    const previousDraft = this.asDraft(snapshot.draft);
    const result = await this.generator.generate({
      profile,
      messages: session.messages || [],
      company: document.company,
      role: document.role,
      offerText: document.offerText,
      answers,
      analysis: document.analysis,
      cvLang,
      includeLetter,
      letterLang,
      selector: options.selector || document.selector,
      revisionInstruction: options.revisionInstruction,
      previousDraft
    });
    const density = this.density(result.draft, privateKnowledge);
    document.cvLang = cvLang;
    document.letterLang = letterLang;
    document.includeLetter = includeLetter;
    document.selector = result.selector;
    document.llmModel = result.selector;
    document.targetedCv = result.targetedCv;
    document.questions = [];
    document.coverLetter = result.draft.coverLetterBody;
    document.cvTex = this.renderer.renderCv(profile, result.draft);
    document.letterTex = includeLetter
      ? this.renderer.renderLetter(profile, document.company, document.role, result.draft.coverLetterBody, letterLang)
      : '';
    document.cvDownloadReady = true;
    document.letterDownloadReady = Boolean(document.letterTex);
    document.status = 'generated';
    document.agentSnapshot = {
      ...snapshot,
      answers,
      draft: result.draft,
      knowledgeDigest: privateKnowledge.sourceDigest,
      editorialReferences: this.referenceSnapshot(privateKnowledge),
      density
    };
    this.markGeneratedFields(document);
    await document.save();
    return this.serialize(document);
  }

  private async profile(userId: string, query: string): Promise<JsonRecord> {
    const [helperProfile, privateKnowledge] = await Promise.all([
      this.cvService.getHelperProfile(userId),
      this.knowledge.context(userId, query)
    ]);
    const helper = this.asRecord(this.asRecord(helperProfile).profile);
    const decisionContainer = privateKnowledge.decisionProfile;
    const decision = this.asRecord(decisionContainer.structured);
    const facts = privateKnowledge.memoryFacts;
    const fact = (category: string, key: string): string => {
      const found = facts.find((item) => this.asString(item.category) === category && this.asString(item.fact_key) === key);
      return found ? this.asString(found.value) : '';
    };
    const helperIdentity = this.asRecord(helper.identity);
    const helperLinks = this.asRecord(helperIdentity.links);
    const identity = {
      ...helperIdentity,
      fullName: this.asString(helperIdentity.fullName) || fact('identity', 'name') || 'Guillaume Boileau',
      email: this.asString(helperIdentity.email) || fact('identity', 'email'),
      phone: this.asString(helperIdentity.phone) || fact('identity', 'phone'),
      location: this.asString(helperIdentity.location) || fact('identity', 'location'),
      links: {
        ...helperLinks,
        linkedin: this.asString(helperLinks.linkedin) || fact('identity', 'linkedin'),
        orcid: this.asString(helperLinks.orcid) || fact('identity', 'orcid')
      }
    };
    const decisionExperiences = this.asRecordArray(decision.experiences).map((item) => {
      const [startDate, endDate] = this.asString(item.period).split('-');
      return {
        company: this.asString(item.employer),
        role: this.asString(item.role),
        startDate: startDate || '',
        endDate: endDate || null,
        location: this.asString(item.location),
        bullets: this.asStringArray(item.confirmed_activities),
        description: this.asStringArray(item.confirmed_activities).join(' ')
      };
    });
    const helperExperiences = this.asRecordArray(helper.experience);
    const experience = decisionExperiences.length ? decisionExperiences : helperExperiences;
    const decisionEducation = this.asRecordArray(decision.education).map((item) => {
      const [startDate, endDate] = this.asString(item.period).split('-');
      return {
        degree: this.asString(item.degree),
        school: this.asString(item.institution),
        startDate: startDate || '',
        endDate: endDate || null,
        location: ''
      };
    });
    const languageMap = this.asRecord(decision.languages);
    const languages = Object.entries(languageMap).map(([name, raw]) => {
      const item = this.asRecord(raw);
      return `${name} — ${this.asString(item.level) || this.asString(item.status)}`;
    });
    return {
      ...helper,
      identity,
      experience,
      education: decisionEducation.length ? decisionEducation : this.asRecordArray(helper.education),
      skills: {
        ...this.asRecord(helper.skills),
        languages,
        decisionCompetencies: decision.competencies
      },
      privateKnowledge: {
        decisionProfile: decision,
        sourceDocuments: decisionContainer.sourceDocuments,
        confirmedFacts: facts,
        workflowRules: privateKnowledge.workflowRules,
        historicalCvReferences: privateKnowledge.references.map((reference) => ({
          sourceId: reference.sourceId,
          filename: reference.filename,
          sourcePath: reference.sourcePath,
          tagline: reference.tagline,
          score: reference.score,
          content: reference.plainText
        })),
        decisionSemantics: decision.decision_semantics,
        hardRules: decision.hard_rules,
        careerPreferences: decision.career_preferences,
        matchEnginePolicy: decision.match_engine_policy,
        limitations: decision.limitations
      }
    };
  }

  private density(draft: CvAgentDraft, privateKnowledge: CvAgentKnowledgeContext) {
    const draftCharacters = JSON.stringify(draft.cv).length;
    const referenceCharacters = privateKnowledge.references
      .map((reference) => reference.metrics.characters)
      .filter((value) => value > 0)
      .sort((left, right) => left - right);
    const medianCharacters = referenceCharacters.length
      ? referenceCharacters[Math.floor(referenceCharacters.length / 2)]
      : 0;
    const ratio = medianCharacters ? draftCharacters / medianCharacters : 1;
    return {
      status: ratio >= 0.42 ? 'ok' : 'too_light',
      draftCharacters,
      medianReferenceCharacters: medianCharacters,
      ratio: Number(ratio.toFixed(2))
    };
  }

  private referenceSnapshot(privateKnowledge: CvAgentKnowledgeContext) {
    return privateKnowledge.references.map((reference) => ({
      sourceId: reference.sourceId,
      filename: reference.filename,
      sourcePath: reference.sourcePath,
      tagline: reference.tagline,
      score: reference.score,
      metrics: reference.metrics
    }));
  }

  private async sessionDocument(userId: string): Promise<CvAgentSessionDocument> {
    await this.knowledge.assertOwner(userId);
    const ownerId = this.objectId(userId);
    const existing = await this.sessions.findOne({ userId: ownerId }).exec();
    if (existing) return existing;
    return this.sessions.create({
      userId: ownerId,
      messages: [],
      pendingPublicProfile: null,
      pendingPublicProfileSummary: ''
    });
  }

  private async findOwned(userId: string, id: string): Promise<CvApplicationDocument> {
    await this.knowledge.assertOwner(userId);
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('cv_application_not_found');
    const document = await this.applications.findOne({
      _id: new Types.ObjectId(id),
      userId: this.objectId(userId)
    });
    if (!document) throw new NotFoundException('cv_application_not_found');
    return document;
  }

  private objectId(value: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(value)) throw new NotFoundException('user_not_found');
    return new Types.ObjectId(value);
  }

  private mergeAnswers(current: CvAgentAnswer[], incoming: CvAgentAnswer[]): CvAgentAnswer[] {
    const merged = new Map<string, CvAgentAnswer>();
    for (const answer of [...current, ...incoming]) {
      const key = answer.questionId !== undefined ? `id:${answer.questionId}` : `question:${answer.question.toLowerCase()}`;
      merged.set(key, answer);
    }
    return [...merged.values()];
  }

  private asAnswers(value: unknown): CvAgentAnswer[] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => this.asRecord(item)).map((item) => ({
      questionId: typeof item.questionId === 'number' ? item.questionId : undefined,
      question: typeof item.question === 'string' ? item.question : '',
      answer: typeof item.answer === 'string' ? item.answer : ''
    })).filter((item) => item.question && item.answer);
  }

  private asDraft(value: unknown): CvAgentDraft | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    return value as CvAgentDraft;
  }

  private asRecord(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
  }

  private asRecordArray(value: unknown): JsonRecord[] {
    return Array.isArray(value)
      ? value.map((item) => this.asRecord(item)).filter((item) => Object.keys(item).length > 0)
      : [];
  }

  private asString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private asStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.map((item) => this.asString(item)).filter(Boolean) : [];
  }

  private markGeneratedFields(document: CvApplicationDocument): void {
    for (const field of ['analysis', 'targetedCv', 'questions', 'agentSnapshot']) document.markModified(field);
  }

  private serializeSession(session: CvAgentSessionDocument) {
    return {
      messages: (session.messages || []).map((message) => ({
        role: message.role,
        content: message.content,
        createdAt: message.createdAt
      })),
      pendingPublicProfileSummary: session.pendingPublicProfileSummary || '',
      pendingPublicProfile: session.pendingPublicProfile || null
    };
  }

  private serialize(document: CvApplicationDocument) {
    const snapshot = this.asRecord(document.agentSnapshot);
    return {
      id: document.id as string,
      agentRunId: document.agentRunId,
      company: document.company,
      role: document.role,
      offerUrl: document.offerUrl || '',
      offerText: document.offerText,
      cvLang: document.cvLang,
      letterLang: document.letterLang,
      includeLetter: document.includeLetter,
      selector: document.selector,
      variant: document.variant,
      status: document.status,
      engine: 'typescript' as const,
      model: document.llmModel || '',
      analysis: document.analysis,
      targetedCv: document.targetedCv,
      questions: document.questions || [],
      coverLetter: document.coverLetter,
      templateName: document.templateName || 'AltaCV',
      cvDownloadReady: Boolean(document.cvTex),
      letterDownloadReady: Boolean(document.letterTex),
      sourceDownloadReady: Boolean(document.cvTex),
      editorialReferences: this.asRecordArray(snapshot.editorialReferences),
      density: this.asRecord(snapshot.density),
      knowledgeDigest: this.asString(snapshot.knowledgeDigest),
      notes: document.notes || '',
      createdAt: document.createdAt?.toISOString() || '',
      updatedAt: document.updatedAt?.toISOString() || ''
    };
  }

  private slug(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'document';
  }
}
