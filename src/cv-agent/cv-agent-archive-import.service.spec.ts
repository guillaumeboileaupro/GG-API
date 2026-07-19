import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CvAgentArchiveImportService } from './cv-agent-archive-import.service';
import { CvAgentSourceService } from './cv-agent-source.service';
import { UsersService } from '../users/users.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';

const userId = '507f1f77bcf86cd799439011';

describe('CvAgentArchiveImportService', () => {
  const sourceService = {
    replaceSnapshot: jest.fn().mockResolvedValue(undefined),
    status: jest.fn().mockResolvedValue({ total: 3, counts: { profile: 1, historical_cv: 1, template: 1 } })
  };
  const usersService = { findById: jest.fn().mockResolvedValue({ email: 'guillaume@example.test' }) };
  const knowledgeService = {
    upsert: jest.fn().mockResolvedValue(undefined),
    appendLearnedFacts: jest.fn().mockResolvedValue(undefined)
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CV_AGENT_PRIVATE_OWNER_EMAIL = 'guillaume@example.test';
  });

  afterEach(() => {
    delete process.env.CV_AGENT_PRIVATE_OWNER_EMAIL;
  });

  function service(entries: Record<string, Uint8Array>) {
    const instance = new CvAgentArchiveImportService(
      sourceService as unknown as CvAgentSourceService,
      usersService as unknown as UsersService,
      knowledgeService as unknown as CvAgentKnowledgeService
    );
    jest.spyOn(instance as unknown as { zipLib: () => unknown }, 'zipLib').mockReturnValue({
      unzipSync: () => entries,
      strFromU8: (buffer: Uint8Array) => Buffer.from(buffer).toString('utf-8')
    });
    return instance;
  }

  function file(): Express.Multer.File {
    return { originalname: 'Resume_guillaume_boileau_phd.zip', buffer: Buffer.from('zip') } as Express.Multer.File;
  }

  it('imports only useful text sources from a local archive', async () => {
    const result = await service({
      'Resume_guillaume_boileau_phd(2)/guillaume_profile_connaissance_complete_v4.json': Buffer.from('{}'),
      'Resume_guillaume_boileau_phd(2)/private_profile_seed_guillaume.json': Buffer.from(JSON.stringify({
        facts: [{ category: 'identity', fact_key: 'name', value: 'Guillaume Boileau', status: 'confirmed', confidence: 1, source_ref: 'chat', tags: ['identity'] }]
      })),
      'Resume_guillaume_boileau_phd(2)/applications/demo/CV_demo.tex': Buffer.from('\\documentclass{altacv}'),
      'Resume_guillaume_boileau_phd(2)/templates/cv/altacv.cls': Buffer.from('\\NeedsTeXFormat{LaTeX2e}'),
      'Resume_guillaume_boileau_phd(2)/templates/cv/sample.bst': Buffer.from('ENTRY { author } {} {}'),
      'Resume_guillaume_boileau_phd(2)/.git/config': Buffer.from('private'),
      'Resume_guillaume_boileau_phd(2)/.venv/lib/site.py': Buffer.from('cache'),
      'Resume_guillaume_boileau_phd(2)/main.pdf': Buffer.from('%PDF')
    }).importZip(userId, file());

    expect(result.imported).toBe(5);
    expect(result.facts).toBe(1);
    expect(result.skippedReasons).toEqual({ git_metadata: 1, cache_or_dependency: 1, binary_or_deferred: 1 });
    expect(sourceService.replaceSnapshot).toHaveBeenCalledWith(userId, [
      expect.objectContaining({ kind: 'profile', path: 'guillaume_profile_connaissance_complete_v4.json', branch: 'local-archive' }),
      expect.objectContaining({ kind: 'profile', path: 'private_profile_seed_guillaume.json' }),
      expect.objectContaining({
        kind: 'historical_cv',
        path: 'applications/demo/CV_demo.tex',
        metadata: expect.objectContaining({ textSize: expect.any(Number), tokenCount: expect.any(Number) })
      }),
      expect.objectContaining({ kind: 'template', path: 'templates/cv/altacv.cls' }),
      expect.objectContaining({ kind: 'template', path: 'templates/cv/sample.bst' })
    ]);
    expect(knowledgeService.upsert).toHaveBeenCalledWith(userId, expect.objectContaining({
      version: expect.stringMatching(/^local-archive:/),
      memory: expect.objectContaining({
        importedArchive: expect.objectContaining({ archiveName: 'Resume_guillaume_boileau_phd.zip', seedFacts: 1 })
      })
    }));
    expect(knowledgeService.appendLearnedFacts).toHaveBeenCalledWith(userId, [
      expect.objectContaining({ category: 'identity', factKey: 'name', value: 'Guillaume Boileau' })
    ]);
  });

  it('supports dry-run without replacing Mongo sources', async () => {
    const result = await service({ 'profile/guillaume_profile.yaml': Buffer.from('name: Guillaume') }).importZip(userId, file(), true);

    expect(result.dryRun).toBe(true);
    expect(result.imported).toBe(1);
    expect(sourceService.replaceSnapshot).not.toHaveBeenCalled();
    expect(knowledgeService.upsert).not.toHaveBeenCalled();
  });

  it('maps yaml profile files into structured knowledge memory', async () => {
    await service({ 'profile/guillaume_profile.yaml': Buffer.from('name: Guillaume\nskills:\n  - NestJS') }).importZip(userId, file());

    expect(knowledgeService.upsert).toHaveBeenCalledWith(userId, expect.objectContaining({
      memory: expect.objectContaining({
        yamlProfiles: [
          expect.objectContaining({
            path: 'profile/guillaume_profile.yaml',
            parsed: expect.objectContaining({ name: 'Guillaume', skills: ['NestJS'] })
          })
        ]
      })
    }));
  });

  it('rejects unsafe paths and non-owner imports', async () => {
    await expect(service({ '../evil.tex': Buffer.from('boom') }).importZip(userId, file())).rejects.toBeInstanceOf(BadRequestException);

    usersService.findById.mockResolvedValueOnce({ email: 'someone@example.test' });
    await expect(service({ 'profile/guillaume_profile.yaml': Buffer.from('name: Guillaume') }).importZip(userId, file())).rejects.toBeInstanceOf(ForbiddenException);
  });
});
