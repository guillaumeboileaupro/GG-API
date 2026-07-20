import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CvAgentArchiveImportService } from './cv-agent-archive-import.service';
import { CvAgentSourceService } from './cv-agent-source.service';
import { UsersService } from '../users/users.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';

const userId = '507f1f77bcf86cd799439011';
const sqliteBin = process.env.CV_AGENT_SQLITE_BIN || 'sqlite3';
const sqliteAvailable = (() => {
  const directory = mkdtempSync(join(tmpdir(), 'cv-agent-sqlite-probe-'));
  try {
    execFileSync(sqliteBin, [join(directory, 'probe.db'), 'create table probe (id integer);'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
})();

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
  const sessions = {
    updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(undefined) })
  };

  beforeEach(() => {
    jest.clearAllMocks();
    sessions.updateOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(undefined) });
    process.env.CV_AGENT_PRIVATE_OWNER_EMAIL = 'guillaume@example.test';
  });

  afterEach(() => {
    delete process.env.CV_AGENT_PRIVATE_OWNER_EMAIL;
    delete process.env.CV_AGENT_SQLITE_BIN;
  });

  function service(entries: Record<string, Uint8Array>) {
    const instance = new CvAgentArchiveImportService(
      sourceService as unknown as CvAgentSourceService,
      usersService as unknown as UsersService,
      knowledgeService as unknown as CvAgentKnowledgeService,
      sessions as never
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
      'Resume_guillaume_boileau_phd(2)/moi.jpeg': Buffer.from([255, 216, 255, 217]),
      'Resume_guillaume_boileau_phd(2)/.git/config': Buffer.from('private'),
      'Resume_guillaume_boileau_phd(2)/.venv/lib/site.py': Buffer.from('cache'),
      'Resume_guillaume_boileau_phd(2)/main.pdf': Buffer.from('%PDF')
    }).importZip(userId, file());

    expect(result.imported).toBe(6);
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
      expect.objectContaining({ kind: 'template', path: 'templates/cv/sample.bst' }),
      expect.objectContaining({
        kind: 'template',
        path: 'moi.jpeg',
        content: Buffer.from([255, 216, 255, 217]).toString('base64'),
        metadata: expect.objectContaining({ encoding: 'base64' })
      })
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

  (sqliteAvailable ? it : it.skip)('imports a minimal legacy SQLite profile database from the archive', async () => {
    process.env.CV_AGENT_SQLITE_BIN = sqliteBin;
    const directory = mkdtempSync(join(tmpdir(), 'cv-agent-sqlite-spec-'));
    const databasePath = join(directory, 'profile.db');
    try {
      try {
        execFileSync(sqliteBin, [databasePath, `
          create table facts (id integer primary key autoincrement, category text, fact_key text, value text, status text, confidence real, source_type text, source_ref text, source_date text, created_at text, updated_at text);
          create table fact_tags (fact_id integer, tag text);
          create table offers (id integer primary key autoincrement, raw_text text, analysis_json text, created_at text);
          create table questions (id integer primary key autoincrement, offer_id integer, question_key text, question_text text, rationale text, requirement text, priority integer, status text, answer_text text, created_at text, answered_at text);
          create table matches (id integer primary key autoincrement, offer_id integer, score integer, result_json text, validated integer, created_at text);
          create table chat_messages (id integer primary key autoincrement, role text, content text, created_at text);
          insert into facts (category, fact_key, value, status, confidence, source_type, source_ref, source_date, created_at, updated_at) values ('identity', 'city', 'Toulouse', 'confirmed', 1.0, 'sqlite', 'fixture', '2026-01-01', '2026-01-01', '2026-01-01');
          insert into fact_tags (fact_id, tag) values (1, 'location');
          insert into offers (raw_text, analysis_json, created_at) values ('Offer text', '{}', '2026-01-01');
          insert into questions (offer_id, question_key, question_text, rationale, requirement, priority, status, answer_text, created_at, answered_at) values (1, 'q1', 'Question?', 'Rationale', 'Req', 50, 'answered', 'Answer', '2026-01-01', '2026-01-02');
          insert into matches (offer_id, score, result_json, validated, created_at) values (1, 80, '{}', 1, '2026-01-01');
          insert into chat_messages (role, content, created_at) values ('user', 'Bonjour', '2026-01-01');
        `]);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
        throw error;
      }

      const result = await service({
        'data/profile.db': readFileSync(databasePath),
        'private_profile_seed_guillaume.json': Buffer.from(JSON.stringify({ facts: [] }))
      }).importZip(userId, file());

      expect(result.legacySqlite).toBe(true);
      expect(knowledgeService.upsert).toHaveBeenCalledWith(userId, expect.objectContaining({
        memory: expect.objectContaining({
          importedArchive: expect.objectContaining({ sqliteFacts: 1 }),
          legacyProfileDb: expect.objectContaining({
            path: 'data/profile.db',
            facts: [expect.objectContaining({ category: 'identity', fact_key: 'city', tags: ['location'] })],
            offers: [expect.objectContaining({ raw_text: 'Offer text' })],
            questions: [expect.objectContaining({ question_key: 'q1' })],
            matches: [expect.objectContaining({ score: 80 })],
            chatMessages: [expect.objectContaining({ content: 'Bonjour' })]
          })
        })
      }));
      expect(knowledgeService.appendLearnedFacts).toHaveBeenCalledWith(userId, [
        expect.objectContaining({ category: 'identity', factKey: 'city', value: 'Toulouse', tags: ['location'] })
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('loads the most recent legacy SQLite chat messages into the active session', async () => {
    const instance = service({ 'data/profile.db': Buffer.from('SQLite format 3') });
    const sqliteSpy = jest.spyOn(instance as never, 'importLegacySqlite') as jest.SpyInstance;
    sqliteSpy.mockResolvedValue({
      path: 'data/profile.db',
      checksum: 'fixture',
      facts: [],
      factTags: [],
      offers: [],
      questions: [],
      matches: [],
      chatMessages: [
        { role: 'user', content: 'Question récente', created_at: '2026-01-02' },
        { role: 'assistant', content: 'Réponse ancienne', created_at: '2026-01-01' }
      ]
    });

    await instance.importZip(userId, file());

    expect(sessions.updateOne).toHaveBeenCalledWith(
      { userId: expect.anything() },
      { $set: {
        userId: expect.anything(),
        messages: [
          { role: 'assistant', content: 'Réponse ancienne', createdAt: '2026-01-01' },
          { role: 'user', content: 'Question récente', createdAt: '2026-01-02' }
        ]
      } },
      { upsert: true }
    );
  });

  it('rejects unsafe paths and non-owner imports', async () => {
    await expect(service({ '../evil.tex': Buffer.from('boom') }).importZip(userId, file())).rejects.toBeInstanceOf(BadRequestException);

    usersService.findById.mockResolvedValueOnce({ email: 'someone@example.test' });
    await expect(service({ 'profile/guillaume_profile.yaml': Buffer.from('name: Guillaume') }).importZip(userId, file())).rejects.toBeInstanceOf(ForbiddenException);
  });
});
