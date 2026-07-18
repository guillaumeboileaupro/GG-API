import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CvService } from '../cv/cv.service';
import { CvAgentClientService, CvAgentRemoteRun } from './cv-agent-client.service';
import {
  AnalyzeCvApplicationDto,
  AnswerCvApplicationDto,
  ChatCvAgentDto,
  GenerateCvApplicationDto,
  ProposePublicCvProfileDto,
  ReviseCvApplicationDto,
  UpdateCvApplicationDto
} from './dto/cv-application.dto';
import { CvApplication, CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentSession, CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

type JsonRecord = Record<string, unknown>;

@Injectable()
export class CvAgentService {
  constructor(
    @InjectModel(CvApplication.name)
    private readonly applications: Model<CvApplicationDocument>,
    @InjectModel(CvAgentSession.name)
    private readonly sessions: Model<CvAgentSessionDocument>,
    private readonly cvService: CvService,
    private readonly client: CvAgentClientService
  ) {}

  models() {
    return this.client.models();
  }

  async list(userId: string) {
    const documents = await this.applications.find({ userId: this.objectId(userId) }).sort({ updatedAt: -1 }).exec();
    return documents.map((document) => this.serialize(document));
  }

  async get(userId: string, id: string) {
    return this.serialize(await this.findOwned(userId, id));
  }

  async getSession(userId: string) {
    const [remote, session] = await Promise.all([this.client.session(), this.sessionDocument(userId)]);
    return this.serializeSession(remote.messages, session);
  }

  async chat(userId: string, input: ChatCvAgentDto) {
    const [remote, session] = await Promise.all([
      this.client.chat(input.message.trim(), input.selector?.trim(), input.runId?.trim()),
      this.sessionDocument(userId)
    ]);
    return this.serializeSession(remote.messages, session);
  }

  async clearSession(userId: string) {
    const [remote, session] = await Promise.all([this.client.clearSession(), this.sessionDocument(userId)]);
    session.pendingPublicProfile = null;
    session.pendingPublicProfileSummary = '';
    session.markModified('pendingPublicProfile');
    await session.save();
    return this.serializeSession(remote.messages, session);
  }

  async analyze(userId: string, input: AnalyzeCvApplicationDto) {
    const remote = await this.client.analyze({
      offerText: input.offerText.trim(),
      selector: input.selector?.trim(),
      variant: input.variant?.trim() || 'auto'
    });
    const parsedCompany = this.asString(remote.job.company);
    const parsedRole = this.asString(remote.job.title);
    const document = await this.applications.create({
      userId: this.objectId(userId),
      agentRunId: remote.run_id,
      company: parsedCompany && parsedCompany !== 'unknown' ? parsedCompany : input.company.trim(),
      role: parsedRole && parsedRole !== 'unknown' ? parsedRole : input.role.trim(),
      offerUrl: input.offerUrl?.trim() || '',
      offerText: input.offerText.trim(),
      cvLang: input.cvLang || 'fr',
      letterLang: input.letterLang || 'fr',
      includeLetter: input.includeLetter ?? true,
      selector: remote.selector,
      variant: remote.variant,
      status: 'draft',
      llmModel: remote.selector,
      analysis: this.mapAnalysis(remote),
      targetedCv: this.mapTargetedCv(remote),
      questions: this.mapQuestions(remote),
      coverLetter: this.coverLetter(remote),
      templateName: 'AltaCV',
      cvDownloadReady: this.documentReady(remote, 'cv'),
      letterDownloadReady: this.documentReady(remote, 'letter'),
      agentSnapshot: remote,
      notes: ''
    });
    return this.serialize(document);
  }

  async answer(userId: string, id: string, input: AnswerCvApplicationDto) {
    const document = await this.findOwned(userId, id);
    const remote = await this.client.answer(document.agentRunId, {
      selector: input.selector?.trim() || document.selector,
      answers: input.answers.map((item) => ({
        questionId: item.questionId,
        question: item.question.trim(),
        answer: item.answer.trim()
      }))
    });
    this.applyRemote(document, remote);
    document.status = 'draft';
    await document.save();
    return this.serialize(document);
  }

  async generate(userId: string, id: string, input: GenerateCvApplicationDto) {
    const document = await this.findOwned(userId, id);
    document.cvLang = input.cvLang || (document.cvLang as 'fr' | 'en') || 'fr';
    document.letterLang = input.letterLang || (document.letterLang as 'fr' | 'en') || 'fr';
    document.includeLetter = input.includeLetter ?? document.includeLetter;
    const remote = await this.client.generate(document.agentRunId, {
      selector: input.selector?.trim() || document.selector,
      cvLang: document.cvLang as 'fr' | 'en',
      includeLetter: document.includeLetter,
      letterLang: document.letterLang as 'fr' | 'en'
    });
    this.applyRemote(document, remote);
    document.status = 'generated';
    await document.save();
    return this.serialize(document);
  }

  async revise(userId: string, id: string, input: ReviseCvApplicationDto) {
    const document = await this.findOwned(userId, id);
    const cvLang = input.cvLang || (document.cvLang as 'fr' | 'en') || 'fr';
    const letterLang = input.letterLang || (document.letterLang as 'fr' | 'en') || 'fr';
    const includeLetter = input.includeLetter ?? document.includeLetter;
    const remote = await this.client.revise(document.agentRunId, {
      instruction: input.instruction.trim(),
      selector: input.selector?.trim() || document.selector,
      cvLang,
      includeLetter,
      letterLang
    });
    document.cvLang = cvLang;
    document.letterLang = letterLang;
    document.includeLetter = includeLetter;
    this.applyRemote(document, remote);
    document.status = 'generated';
    await document.save();
    return this.serialize(document);
  }

  async download(userId: string, id: string, kind: 'cv' | 'letter') {
    const document = await this.findOwned(userId, id);
    const ready = kind === 'cv' ? document.cvDownloadReady : document.letterDownloadReady;
    if (!ready) throw new BadRequestException('cv_agent_document_not_generated');
    return {
      buffer: await this.client.download(document.agentRunId, kind),
      filename: `${this.slug(document.company)}-${this.slug(document.role)}-${kind === 'cv' ? 'CV' : 'lettre'}.pdf`
    };
  }

  async proposePublicProfile(userId: string, input: ProposePublicCvProfileDto) {
    const session = await this.sessionDocument(userId);
    const helperProfile = await this.cvService.getHelperProfile(userId);
    const profile = this.extractProfile(helperProfile);
    const proposal = await this.client.proposePublicProfile({
      currentProfile: profile,
      instruction: input.instruction?.trim() || '',
      selector: input.selector?.trim()
    });
    session.pendingPublicProfile = proposal.profile;
    session.pendingPublicProfileSummary = proposal.summary;
    session.markModified('pendingPublicProfile');
    await session.save();
    const remote = await this.client.session();
    return this.serializeSession(remote.messages, session);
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

  private applyRemote(document: CvApplicationDocument, remote: CvAgentRemoteRun): void {
    document.selector = remote.selector;
    document.variant = remote.variant;
    document.llmModel = remote.selector;
    document.analysis = this.mapAnalysis(remote);
    document.targetedCv = this.mapTargetedCv(remote);
    document.questions = this.mapQuestions(remote);
    document.coverLetter = this.coverLetter(remote);
    document.cvDownloadReady = this.documentReady(remote, 'cv');
    document.letterDownloadReady = this.documentReady(remote, 'letter');
    document.agentSnapshot = remote as unknown as Record<string, unknown>;
    document.markModified('analysis');
    document.markModified('targetedCv');
    document.markModified('questions');
    document.markModified('agentSnapshot');
  }

  private mapAnalysis(remote: CvAgentRemoteRun) {
    const match = remote.match;
    const brief = remote.brief;
    return {
      keywords: this.asStringArray(match.matched_keywords),
      requiredSkills: this.asStringArray(match.missing_keywords),
      strengths: this.asStringArray(brief.strengths),
      gaps: [...this.asStringArray(brief.gaps), ...this.asStringArray(brief.blockers)],
      recommendations: [
        this.asString(brief.verdict),
        this.asString(brief.recommended_positioning),
        ...this.asStringArray(brief.transferable_skills)
      ].filter(Boolean)
    };
  }

  private mapTargetedCv(remote: CvAgentRemoteRun) {
    const draft = this.asRecord(remote.draft);
    const cv = this.asRecord(draft.cv);
    const skillGroups = this.asRecordArray(cv.skill_groups);
    const experiences = this.asRecordArray(cv.experiences).map((experience) => ({
      company: this.asString(experience.source_id),
      role: this.asString(experience.display_title),
      bullets: [
        this.asString(experience.context),
        this.asString(experience.objective),
        ...this.asStringArray(experience.bullets)
      ].filter(Boolean)
    }));
    return {
      title: this.asString(cv.tagline) || this.asString(remote.job.title),
      summary: this.asString(cv.profile_summary) || this.asString(remote.brief.verdict),
      skills: skillGroups.flatMap((group) => this.asStringArray(group.skills)),
      experiences
    };
  }

  private mapQuestions(remote: CvAgentRemoteRun) {
    return remote.questions.map((question) => ({
      source: question.source,
      questionId: question.question_id ?? undefined,
      question: question.question,
      rationale: question.rationale,
      requirement: question.requirement ?? undefined
    }));
  }

  private coverLetter(remote: CvAgentRemoteRun): string {
    return this.asString(this.asRecord(remote.draft).cover_letter_body);
  }

  private documentReady(remote: CvAgentRemoteRun, kind: 'cv' | 'letter'): boolean {
    return remote.documents.some((document) => document.kind === kind && document.download_ready);
  }

  private async sessionDocument(userId: string): Promise<CvAgentSessionDocument> {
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

  private extractProfile(value: unknown): JsonRecord {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const profile = (value as JsonRecord).profile;
    return profile && typeof profile === 'object' && !Array.isArray(profile) ? (profile as JsonRecord) : {};
  }

  private serializeSession(
    messages: Array<{ role: 'user' | 'assistant'; content: string; created_at?: string; createdAt?: string }>,
    session: CvAgentSessionDocument
  ) {
    return {
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
        createdAt: message.created_at || message.createdAt || ''
      })),
      pendingPublicProfileSummary: session.pendingPublicProfileSummary || '',
      pendingPublicProfile: session.pendingPublicProfile || null
    };
  }

  private serialize(document: CvApplicationDocument) {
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
      engine: 'cv-repository' as const,
      model: document.llmModel || '',
      analysis: document.analysis,
      targetedCv: document.targetedCv,
      questions: document.questions || [],
      coverLetter: document.coverLetter,
      templateName: document.templateName || 'AltaCV',
      cvDownloadReady: Boolean(document.cvDownloadReady),
      letterDownloadReady: Boolean(document.letterDownloadReady),
      notes: document.notes || '',
      createdAt: document.createdAt?.toISOString() || '',
      updatedAt: document.updatedAt?.toISOString() || ''
    };
  }

  private asRecord(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
  }

  private asRecordArray(value: unknown): JsonRecord[] {
    return Array.isArray(value) ? value.map((item) => this.asRecord(item)).filter((item) => Object.keys(item).length) : [];
  }

  private asString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private asStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.map((item) => this.asString(item)).filter(Boolean) : [];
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
