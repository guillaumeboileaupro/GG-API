import { BadRequestException } from '@nestjs/common';
import { Model } from 'mongoose';
import { CvService } from '../cv/cv.service';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvAgentRepositoryImportService } from './cv-agent-repository-import.service';
import { CvAgentService } from './cv-agent.service';
import { CvAgentSourceService } from './cv-agent-source.service';
import { CvApplicationDocument } from './schemas/cv-application.schema';
import { CvAgentSessionDocument } from './schemas/cv-agent-session.schema';

const userId = '507f1f77bcf86cd799439011';
const applicationId = '507f1f77bcf86cd799439012';

function buildService(options: {
  application?: Partial<CvApplicationDocument>;
  sourceService?: Partial<CvAgentSourceService>;
  repositoryImport?: Partial<CvAgentRepositoryImportService>;
  knowledgeService?: Partial<CvAgentKnowledgeService>;
} = {}) {
  const application = {
    id: applicationId,
    company: 'Éxample SAS',
    role: 'Ingénieur signal',
    cvTex: '\\documentclass{altacv}CV',
    letterTex: '\\documentclass{article}Lettre',
    ...options.application
  } as unknown as CvApplicationDocument;
  const applications = {
    findOne: jest.fn().mockResolvedValue(application)
  };
  const session = {
    messages: [],
    pendingPublicProfile: null,
    pendingPublicProfileSummary: '',
    markModified: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined)
  } as unknown as CvAgentSessionDocument;
  const sessions = {
    findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(session) }),
    create: jest.fn().mockResolvedValue(session)
  };
  const cvService = {
    getHelperProfile: jest.fn().mockResolvedValue({ profile: { identity: { fullName: 'Guillaume' } } })
  };
  const generator = {
    models: jest.fn(),
    chat: jest.fn().mockResolvedValue({ answer: 'Réponse', selector: 'gemini:model' })
  };
  const renderer = {};
  const latex = {};

  const service = new CvAgentService(
    applications as unknown as Model<CvApplicationDocument>,
    sessions as unknown as Model<CvAgentSessionDocument>,
    cvService as unknown as CvService,
    generator as unknown as CvAgentGeneratorService,
    renderer as unknown as CvAgentRendererService,
    latex as unknown as CvAgentLatexService,
    options.knowledgeService as CvAgentKnowledgeService | undefined,
    options.sourceService as CvAgentSourceService | undefined,
    options.repositoryImport as CvAgentRepositoryImportService | undefined
  );

  return { service, application, generator, session };
}

describe('CvAgentService additional coverage', () => {
  it('returns an empty source status when no source service is configured', async () => {
    const { service } = buildService();

    await expect(service.sourceStatus(userId)).resolves.toEqual({
      total: 0,
      counts: {},
      repository: '',
      branch: '',
      commitSha: '',
      importedAt: ''
    });
  });

  it('delegates source status and repository synchronization', async () => {
    const status = { total: 2, counts: { profile: 1 }, repository: 'guillaumeboileaupro/CV', branch: 'main' };
    const sourceService = { status: jest.fn().mockResolvedValue(status) };
    const repositoryImport = { syncForUser: jest.fn().mockResolvedValue(status) };
    const { service } = buildService({ sourceService, repositoryImport });

    await expect(service.sourceStatus(userId)).resolves.toEqual(status);
    await expect(service.syncSources(userId)).resolves.toEqual(status);
    expect(sourceService.status).toHaveBeenCalledWith(userId);
    expect(repositoryImport.syncForUser).toHaveBeenCalledWith(userId);
  });

  it('rejects synchronization when repository import is unavailable', () => {
    const { service } = buildService();

    expect(() => service.syncSources(userId)).toThrow(BadRequestException);
  });

  it('downloads stored CV and letter TeX sources', async () => {
    const { service, application } = buildService();

    await expect(service.downloadTex(userId, applicationId, 'cv')).resolves.toEqual({
      buffer: Buffer.from(application.cvTex, 'utf-8'),
      filename: 'example-sas-ingenieur-signal-CV.tex'
    });
    await expect(service.downloadTex(userId, applicationId, 'letter')).resolves.toEqual({
      buffer: Buffer.from(application.letterTex, 'utf-8'),
      filename: 'example-sas-ingenieur-signal-lettre.tex'
    });
  });

  it('rejects a TeX download before the requested document is generated', async () => {
    const { service } = buildService({ application: { cvTex: '' } });

    await expect(service.downloadTex(userId, applicationId, 'cv')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('uses the public profile when private knowledge is absent', async () => {
    const status = { total: 0, counts: {}, repository: '', branch: '', commitSha: '', importedAt: '' };
    const knowledgeService = { get: jest.fn().mockResolvedValue(null) };
    const sourceService = {
      status: jest.fn().mockResolvedValue(status),
      promptSources: jest.fn().mockResolvedValue([])
    };
    const { service, generator } = buildService({ knowledgeService, sourceService });

    await service.chat(userId, { message: 'Bonjour' });

    expect(generator.chat).toHaveBeenCalledWith(expect.objectContaining({
      profile: { identity: { fullName: 'Guillaume' } }
    }));
    expect(knowledgeService.get).toHaveBeenCalledWith(userId);
  });
});
