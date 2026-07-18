import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CvService } from '../cv/cv.service';
import { GenerateCvApplicationDto, UpdateCvApplicationDto } from './dto/cv-application.dto';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvApplication, CvApplicationDocument } from './schemas/cv-application.schema';

type JsonRecord = Record<string, unknown>;

@Injectable()
export class CvAgentService {
  constructor(
    @InjectModel(CvApplication.name)
    private readonly applications: Model<CvApplicationDocument>,
    private readonly cvService: CvService,
    private readonly generator: CvAgentGeneratorService
  ) {}

  async list(userId: string) {
    const documents = await this.applications.find({ userId: this.objectId(userId) }).sort({ updatedAt: -1 }).exec();
    return documents.map((document) => this.serialize(document));
  }

  async get(userId: string, id: string) {
    const document = await this.findOwned(userId, id);
    return this.serialize(document);
  }

  async generate(userId: string, input: GenerateCvApplicationDto) {
    const helperProfile = await this.cvService.getHelperProfile(userId);
    const profile = this.extractProfile(helperProfile);
    const generation = await this.generator.generate({
      company: input.company.trim(),
      role: input.role.trim(),
      offerText: input.offerText.trim(),
      language: (input.language || 'fr').trim(),
      profile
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
      notes: ''
    });

    return this.serialize(document);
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
      notes: document.notes || '',
      createdAt: document.createdAt?.toISOString() || '',
      updatedAt: document.updatedAt?.toISOString() || ''
    };
  }
}
