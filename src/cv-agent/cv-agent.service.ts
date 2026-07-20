import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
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
import { CvAgentHistoricalReference } from './cv-agent-corpus';
import { CvAgentEditorialGuardService } from './cv-agent-editorial-guard.service';
import { CvAgentAnswer, CvAgentDraft, CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentDocumentKind, CvAgentLatexService, CvAgentLatexSupportFile } from './cv-agent-latex.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvAgentSourceService } from './cv-agent-source.service';
import { CvApplication, CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentChatMessage, CvAgentSession, CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

type JsonRecord = Record<string, unknown>;
type AgentProfileContext = { profile: JsonRecord; references: CvAgentHistoricalReference[]; sourceStatus: JsonRecord };

@Injectable()
export class CvAgentService {
  constructor(
    @InjectModel(CvApplication.name) private readonly applications: Model<CvApplicationDocument>,
    @InjectModel(CvAgentSession.name) private readonly sessions: Model<CvAgentSessionDocument>,
    private readonly cvService: CvService,
    private readonly generator: CvAgentGeneratorService,
    private readonly renderer: CvAgentRendererService,
    private readonly latex: CvAgentLatexService,
    @Optional() private readonly knowledgeService?: CvAgentKnowledgeService,
    @Optional() private readonly sourceService?: CvAgentSourceService,
    @Optional() private readonly editorialGuard?: CvAgentEditorialGuardService
  ) {}

  models() { return this.generator.models(); }

  async sourceStatus(userId: string) {
    const knowledgeService = this.knowledgeService as (CvAgentKnowledgeService & { summary?: (userId: string) => Promise<Record<string, number | string>> }) | undefined;
    const [sources, knowledge] = await Promise.all([
      this.sourceService?.status(userId) ?? Promise.resolve(this.emptySourceStatus()),
      typeof knowledgeService?.summary === 'function'
        ? knowledgeService.summary(userId)
        : Promise.resolve({ version: '', facts: 0, competencies: 0, historicalReferences: 0 })
    ]);
    return { ...sources, knowledge };
  }

  async list(userId: string) {
    const documents = await this.applications.find({ userId: this.objectId(userId) }).sort({ updatedAt: -1 }).exec();
    return documents.map((document) => this.serialize(document));
  }

  async get(userId: string, id: string) { return this.serialize(await this.findOwned(userId, id)); }

  async getSession(userId: string) {
    const [session, sourceStatus] = await Promise.all([this.sessionDocument(userId), this.sourceStatus(userId)]);
    return { ...this.serializeSession(session), sourceStatus };
  }

  async chat(userId: string, input: ChatCvAgentDto) {
    const session = await this.sessionDocument(userId);
    const context = await this.profileContext(userId);
    const userMessage: CvAgentChatMessage = { role: 'user', content: input.message.trim(), createdAt: new Date().toISOString() };
    const history = [...(session.messages || []), userMessage].slice(-100);
    const reply = await this.generator.chat({ profile: context.profile, messages: history, selector: input.selector?.trim() });
    session.messages = [...history, { role: 'assistant', content: reply.answer, createdAt: new Date().toISOString() }].slice(-100) as CvAgentChatMessage[];
    session.markModified('messages');
    await session.save();
    return { ...this.serializeSession(session), sourceStatus: context.sourceStatus };
  }

  async clearSession(userId: string) {
    const session = await this.sessionDocument(userId);
    session.messages = [];
    session.pendingPublicProfile = null;
    session.pendingPublicProfileSummary = '';
    session.markModified('messages');
    session.markModified('pendingPublicProfile');
    await session.save();
    return { ...this.serializeSession(session), sourceStatus: await this.sourceStatus(userId) };
  }

  async analyze(userId: string, input: AnalyzeCvApplicationDto) {
    const offerText = input.offerText.trim();
    const [context, session] = await Promise.all([this.profileContext(userId, offerText), this.sessionDocument(userId)]);
    const result = await this.generator.analyze({
      profile: context.profile,
      messages: session.messages || [],
      company: input.company.trim(),
      role: input.role.trim(),
      offerText,
      answers: [],
      selector: input.selector?.trim()
    });
    const document = await this.applications.create({
      userId: this.objectId(userId),
      agentRunId: randomUUID(),
      company: input.company.trim(),
      role: input.role.trim(),
      offerUrl: input.offerUrl?.trim() || '',
      offerText,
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
      agentSnapshot: { answers: [], draft: null, historicalReferences: this.referenceSummaries(context.references), sourceStatus: context.sourceStatus },
      notes: ''
    });
    return this.serialize(document);
  }

  async answer(userId: string, id: string, input: AnswerCvApplicationDto) {
    const document = await this.findOwned(userId, id);
    const [context, session] = await Promise.all([this.profileContext(userId, document.offerText), this.sessionDocument(userId)]);
    const snapshot = this.asRecord(document.agentSnapshot);
    const answers = this.mergeAnswers(this.asAnswers(snapshot.answers), input.answers.map((item) => ({ questionId: item.questionId, question: item.question.trim(), answer: item.answer.trim() })));
    const result = await this.generator.analyze({
      profile: context.profile,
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
    document.cvCompileStatus = { status: 'pending' };
    document.letterCompileStatus = { status: 'pending' };
    document.status = 'draft';
    document.agentSnapshot = { ...snapshot, answers, draft: null, historicalReferences: this.referenceSummaries(context.references), sourceStatus: context.sourceStatus };
    this.markGeneratedFields(document);
    await document.save();
    return this.serialize(document);
  }

  async generate(userId: string, id: string, input: GenerateCvApplicationDto) {
    return this.generateDocument(userId, await this.findOwned(userId, id), { selector: input.selector?.trim(), cvLang: input.cvLang, includeLetter: input.includeLetter, letterLang: input.letterLang });
  }

  async revise(userId: string, id: string, input: ReviseCvApplicationDto) {
    return this.generateDocument(userId, await this.findOwned(userId, id), { selector: input.selector?.trim(), cvLang: input.cvLang, includeLetter: input.includeLetter, letterLang: input.letterLang, revisionInstruction: input.instruction.trim() });
  }

  async download(userId: string, id: string, kind: CvAgentDocumentKind) {
    const document = await this.findOwned(userId, id);
    const tex = kind === 'cv' ? document.cvTex : document.letterTex;
    if (!tex) throw new BadRequestException('cv_agent_document_not_generated');
    return { buffer: await this.compilePdf(userId, tex, kind), filename: `${this.slug(document.company)}-${this.slug(document.role)}-${kind === 'cv' ? 'CV' : 'lettre'}.pdf` };
  }

  async downloadTex(userId: string, id: string, kind: CvAgentDocumentKind) {
    const document = await this.findOwned(userId, id);
    const tex = kind === 'cv' ? document.cvTex : document.letterTex;
    if (!tex) throw new BadRequestException('cv_agent_document_not_generated');
    return { buffer: Buffer.from(tex, 'utf-8'), filename: `${this.slug(document.company)}-${this.slug(document.role)}-${kind === 'cv' ? 'CV' : 'lettre'}.tex` };
  }

  async proposePublicProfile(userId: string, input: ProposePublicCvProfileDto) {
    const session = await this.sessionDocument(userId);
    const instruction = input.instruction?.trim() || '';
    if (!instruction && !(session.messages || []).length) throw new BadRequestException('cv_agent_public_profile_context_required');
    const proposal = await this.generator.proposePublicProfile({ profile: await this.publicProfile(userId), messages: session.messages || [], instruction, selector: input.selector?.trim() });
    session.pendingPublicProfile = proposal.profile;
    session.pendingPublicProfileSummary = proposal.summary;
    session.markModified('pendingPublicProfile');
    await session.save();
    return { ...this.serializeSession(session), sourceStatus: await this.sourceStatus(userId) };
  }

  async applyPublicProfile(userId: string) {
    const session = await this.sessionDocument(userId);
    const profile = session.pendingPublicProfile;
    if (!profile || !Object.keys(profile).length) throw new BadRequestException('cv_agent_public_profile_proposal_missing');
    const result = await this.cvService.saveHelperProfile(userId, profile);
    session.pendingPublicProfile = null;
    session.pendingPublicProfileSummary = '';
    session.markModified('pendingPublicProfile');
    await session.save();
    return { ok: true as const, profile: result };
  }

  async update(userId: string, id: string, input: UpdateCvApplicationDto) {
    const document = await this.findOwned(userId, id);
    if (input.status) {
      if ((input.status === 'reviewed' || input.status === 'sent') && !this.compilationReady(document)) {
        throw new BadRequestException('cv_agent_final_validation_requires_compiled_documents');
      }
      document.status = input.status;
    }
    if (input.notes !== undefined) document.notes = input.notes.trim();
    await document.save();
    return this.serialize(document);
  }

  async remove(userId: string, id: string) {
    const document = await this.findOwned(userId, id);
    await document.deleteOne();
    return { ok: true } as const;
  }

  private async generateDocument(userId: string, document: CvApplicationDocument, options: { selector?: string; cvLang?: 'fr' | 'en'; includeLetter?: boolean; letterLang?: 'fr' | 'en'; revisionInstruction?: string }) {
    const [context, session] = await Promise.all([this.profileContext(userId, document.offerText), this.sessionDocument(userId)]);
    const snapshot = this.asRecord(document.agentSnapshot);
    const answers = this.asAnswers(snapshot.answers);
    const cvLang = options.cvLang || (document.cvLang as 'fr' | 'en') || 'fr';
    const letterLang = options.letterLang || (document.letterLang as 'fr' | 'en') || 'fr';
    const includeLetter = options.includeLetter ?? document.includeLetter;
    const result = await this.generator.generate({
      profile: context.profile,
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
      previousDraft: this.asDraft(snapshot.draft)
    });
    this.editorialGuard?.validate(result.draft, context.references);
    document.cvLang = cvLang;
    document.letterLang = letterLang;
    document.includeLetter = includeLetter;
    document.selector = result.selector;
    document.llmModel = result.selector;
    document.targetedCv = result.targetedCv;
    document.questions = [];
    document.coverLetter = result.draft.coverLetterBody;
    const supportFiles = await this.latexSupportFiles(userId);
    const cvTex = this.renderer.renderCv(context.profile, result.draft, this.cvTemplate(supportFiles));
    const letterTex = includeLetter ? this.renderer.renderLetter(context.profile, document.company, document.role, result.draft.coverLetterBody, letterLang) : '';
    const cvPdf = await this.compilePdf(userId, cvTex, 'cv', supportFiles);
    const letterPdf = letterTex ? await this.compilePdf(userId, letterTex, 'letter', supportFiles) : null;
    document.cvTex = cvTex;
    document.letterTex = letterTex;
    document.cvCompileStatus = this.compileStatus(cvPdf);
    document.letterCompileStatus = letterPdf ? this.compileStatus(letterPdf) : { status: 'skipped' };
    document.cvDownloadReady = true;
    document.letterDownloadReady = Boolean(document.letterTex);
    document.status = 'generated';
    document.agentSnapshot = { ...snapshot, answers, draft: result.draft, historicalReferences: this.referenceSummaries(context.references), sourceStatus: context.sourceStatus };
    this.markGeneratedFields(document);
    await document.save();
    return this.serialize(document);
  }

  private async publicProfile(userId: string): Promise<JsonRecord> {
    const helperProfile = this.asRecord(await this.cvService.getHelperProfile(userId));
    return this.asRecord(helperProfile.profile);
  }

  private async compilePdf(userId: string, tex: string, kind: CvAgentDocumentKind, supportFiles?: CvAgentLatexSupportFile[]) {
    supportFiles = supportFiles || await this.latexSupportFiles(userId);
    return this.latex.compile(tex, kind, supportFiles);
  }

  private async latexSupportFiles(userId: string): Promise<CvAgentLatexSupportFile[]> {
    return this.sourceService ? await this.sourceService.latexSupportFiles(userId) : [];
  }

  private cvTemplate(supportFiles: CvAgentLatexSupportFile[]): string | undefined {
    return supportFiles
      .filter((file) => file.encoding !== 'base64')
      .find((file) => /(^|\/)(sample|altacv|cv_template)\.tex$/i.test(file.path) && /\\documentclass(?:\[[^\]]*])?\{[^{}]*altacv[^{}]*}/i.test(file.content))
      ?.content;
  }

  private async profileContext(userId: string, offerText = ''): Promise<AgentProfileContext> {
    const [publicProfile, privateKnowledge, sourceStatus, repositorySources] = await Promise.all([
      this.publicProfile(userId),
      this.knowledgeService?.get(userId) ?? Promise.resolve(null),
      this.sourceStatus(userId),
      this.sourceService?.promptSources(userId, 50_000) ?? Promise.resolve([])
    ]);
    if (!privateKnowledge) return { profile: publicProfile, references: [], sourceStatus: sourceStatus as JsonRecord };
    const references = offerText && this.sourceService ? await this.sourceService.selectHistoricalReferences(userId, offerText) : [];
    return {
      profile: {
        ...publicProfile,
        privateKnowledge: {
          version: privateKnowledge.version,
          profile: privateKnowledge.profile,
          criteria: privateKnowledge.criteria,
          memory: privateKnowledge.memory,
          workflow: privateKnowledge.workflow,
          historicalReferenceRules: privateKnowledge.historicalReferences,
          repositorySources,
          selectedHistoricalReferences: references,
          sourceStatus
        }
      },
      references,
      sourceStatus: sourceStatus as JsonRecord
    };
  }

  private referenceSummaries(references: CvAgentHistoricalReference[]) { return references.map(({ path, tagline, score, textSize }) => ({ path, tagline, score, textSize })); }

  private compilationReady(document: CvApplicationDocument): boolean {
    return Boolean(
      document.cvTex &&
      document.cvDownloadReady &&
      document.cvCompileStatus?.status === 'compiled' &&
      (!document.includeLetter || (document.letterTex && document.letterDownloadReady && document.letterCompileStatus?.status === 'compiled'))
    );
  }

  private compileStatus(pdf: Buffer) {
    return { status: 'compiled' as const, compiledAt: new Date().toISOString(), bytes: pdf.length, engine: 'latexmk' };
  }

  private async sessionDocument(userId: string): Promise<CvAgentSessionDocument> {
    const ownerId = this.objectId(userId);
    const existing = await this.sessions.findOne({ userId: ownerId }).exec();
    return existing || this.sessions.create({ userId: ownerId, messages: [], pendingPublicProfile: null, pendingPublicProfileSummary: '' });
  }

  private async findOwned(userId: string, id: string): Promise<CvApplicationDocument> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('cv_application_not_found');
    const document = await this.applications.findOne({ _id: new Types.ObjectId(id), userId: this.objectId(userId) });
    if (!document) throw new NotFoundException('cv_application_not_found');
    return document;
  }

  private objectId(value: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(value)) throw new NotFoundException('user_not_found');
    return new Types.ObjectId(value);
  }

  private mergeAnswers(current: CvAgentAnswer[], incoming: CvAgentAnswer[]): CvAgentAnswer[] {
    const merged = new Map<string, CvAgentAnswer>();
    for (const answer of [...current, ...incoming]) merged.set(answer.questionId !== undefined ? `id:${answer.questionId}` : `question:${answer.question.toLowerCase()}`, answer);
    return [...merged.values()];
  }

  private asAnswers(value: unknown): CvAgentAnswer[] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => this.asRecord(item)).map((item) => ({ questionId: typeof item.questionId === 'number' ? item.questionId : undefined, question: typeof item.question === 'string' ? item.question : '', answer: typeof item.answer === 'string' ? item.answer : '' })).filter((item) => item.question && item.answer);
  }

  private asDraft(value: unknown): CvAgentDraft | undefined { return value && typeof value === 'object' && !Array.isArray(value) ? value as CvAgentDraft : undefined; }
  private asRecord(value: unknown): JsonRecord { return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}; }
  private markGeneratedFields(document: CvApplicationDocument): void { for (const field of ['analysis', 'targetedCv', 'questions', 'agentSnapshot', 'cvCompileStatus', 'letterCompileStatus']) document.markModified(field); }

  private serializeSession(session: CvAgentSessionDocument) {
    return { messages: (session.messages || []).map((message) => ({ role: message.role, content: message.content, createdAt: message.createdAt })), pendingPublicProfileSummary: session.pendingPublicProfileSummary || '', pendingPublicProfile: session.pendingPublicProfile || null };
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
      cvTexReady: Boolean(document.cvTex),
      letterTexReady: Boolean(document.letterTex),
      cvCompileStatus: this.asRecord(document.cvCompileStatus),
      letterCompileStatus: this.asRecord(document.letterCompileStatus),
      historicalReferences: Array.isArray(snapshot.historicalReferences) ? snapshot.historicalReferences : [],
      sourceStatus: this.asRecord(snapshot.sourceStatus),
      notes: document.notes || '',
      createdAt: document.createdAt?.toISOString() || '',
      updatedAt: document.updatedAt?.toISOString() || ''
    };
  }

  private emptySourceStatus(): JsonRecord { return { total: 0, counts: {}, repository: '', branch: '', commitSha: '', importedAt: '' }; }
  private slug(value: string): string { return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'document'; }
}
