import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CvService } from '../cv/cv.service';
import {
  ChatCvAgentDto,
  GenerateCvApplicationDto,
  ProposePublicCvProfileDto,
  UpdateCvApplicationDto
} from './dto/cv-application.dto';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentDocumentKind, CvAgentLatexService } from './cv-agent-latex.service';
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
    private readonly latex: CvAgentLatexService
  ) {}

  async list(userId: string) {
    const documents = await this.applications.find({ userId: this.objectId(userId) }).sort({ updatedAt: -1 }).exec();
    return documents.map((document) => this.serialize(document));
  }

  async get(userId: string, id: string) {
    const document = await this.findOwned(userId, id);
    return this.serialize(document);
  }

  async getSession(userId: string) {
    return this.serializeSession(await this.sessionDocument(userId));
  }

  async chat(userId: string, input: ChatCvAgentDto) {
    const session = await this.sessionDocument(userId);
    const helperProfile = await this.cvService.getHelperProfile(userId);
    const profile = this.extractProfile(helperProfile);
    const userMessage: CvAgentChatMessage = {
      role: 'user',
      content: input.message.trim(),
      createdAt: new Date().toISOString()
    };
    const history = [...(session.messages || []), userMessage].slice(-100);
    const reply = await this.generator.chat({ profile, messages: history });
    session.messages = [
      ...history,
      { role: 'assistant', content: reply.answer, createdAt: new Date().toISOString() } as CvAgentChatMessage
    ].slice(-100);
    session.markModified('messages');
    await session.save();
    return this.serializeSession(session);
  }

  async clearSession(userId: string) {
    const session = await this.sessionDocument(userId);
    session.messages = [];
    session.pendingPublicProfile = null;
    session.pendingPublicProfileSummary = '';
    session.markModified('messages');
    session.markModified('pendingPublicProfile');
    await session.save();
    return this.serializeSession(session);
  }

  async generate(userId: string, input: GenerateCvApplicationDto) {
    const helperProfile = await this.cvService.getHelperProfile(userId);
    const profile = this.extractProfile(helperProfile);
    const session = await this.sessionDocument(userId);
    const generation = await this.generator.generate({
      company: input.company.trim(),
      role: input.role.trim(),
      offerText: input.offerText.trim(),
      language: (input.language || 'fr').trim(),
      profile,
      messages: session.messages || []
    });

    const document = await this.applications.create({
      userId: this.objectId(userId),
      company: input.company.trim(),
      role: input.role.trim(),
      offerUrl: input.offerUrl?.trim() || '',
      offerText: input.offerText.trim(),
      language: (input.language || 'fr').trim(),
      status: 'generated',
      engine: generation.engine,
      model: generation.model,
      analysis: generation.analysis,
      targetedCv: generation.targetedCv,
      coverLetter: generation.coverLetter,
      cvTex: generation.cvTex,
      letterTex: generation.letterTex,
      templateName: generation.templateName,
      notes: ''
    });

    return this.serialize(document);
  }

  async download(userId: string, id: string, kind: CvAgentDocumentKind) {
    const document = await this.findOwned(userId, id);
    const tex = kind === 'cv' ? document.cvTex : document.letterTex;
    if (!tex) throw new BadRequestException('cv_agent_document_not_generated');
    const buffer = await this.latex.compile(tex, kind);
    const suffix = kind === 'cv' ? 'CV' : 'lettre';
    return {
      buffer,
      filename: `${this.slug(document.company)}-${this.slug(document.role)}-${suffix}.pdf`
    };
  }

  async proposePublicProfile(userId: string, input: ProposePublicCvProfileDto) {
    const session = await this.sessionDocument(userId);
    const instruction = input.instruction?.trim() || '';
    if (!instruction && !(session.messages || []).length) {
      throw new BadRequestException('cv_agent_public_profile_context_required');
    }
    const helperProfile = await this.cvService.getHelperProfile(userId);
    const profile = this.extractProfile(helperProfile);
    const proposal = await this.generator.proposePublicProfile({
      profile,
      messages: session.messages || [],
      instruction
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
    const record = value as JsonRecord;
    const profile = record.profile;
    return profile && typeof profile === 'object' && !Array.isArray(profile) ? (profile as JsonRecord) : {};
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
    return {
      id: document.id as string,
      company: document.company,
      role: document.role,
      offerUrl: document.offerUrl || '',
      offerText: document.offerText,
      language: document.language,
      status: document.status,
      engine: document.engine,
      model: document.model || '',
      analysis: document.analysis,
      targetedCv: document.targetedCv,
      coverLetter: document.coverLetter,
      templateName: document.templateName || 'AltaCV',
      cvDownloadReady: Boolean(document.cvTex),
      letterDownloadReady: Boolean(document.letterTex),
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
