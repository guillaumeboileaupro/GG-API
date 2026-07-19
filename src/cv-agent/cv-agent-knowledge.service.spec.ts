import { NotFoundException } from '@nestjs/common';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Model } from 'mongoose';
import { UsersService } from '../users/users.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentKnowledgeDocument } from './schemas/cv-agent-knowledge.schema';

const userId = '507f1f77bcf86cd799439011';

type KnowledgeModelMock = {
  findOne: jest.Mock;
  findOneAndUpdate: jest.Mock;
};

function document(overrides: Partial<CvAgentKnowledgeDocument> = {}): CvAgentKnowledgeDocument {
  return {
    userId,
    ownerEmail: 'guillaume@example.test',
    schemaVersion: 2,
    decisionProfile: {
      structured: {
        competencies: { python: {}, signal: {} },
        experiences: [{ employer: 'CNES' }],
        education: [{ degree: 'Doctorat' }],
        projects: [{ title: 'LISA' }],
        publications_and_research_outputs: [{ title: 'Paper' }]
      },
      sourceDocuments: [{ sourcePath: 'profile/skills.yaml' }]
    },
    memoryFacts: [
      { fact_key: 'confirmed', status: 'confirmed' },
      { fact_key: 'rejected', status: 'rejected' }
    ],
    historicalCvs: [
      {
        sourceId: 'cv-spatial',
        filename: 'CV_spatial.tex',
        sourcePath: 'CV_spatial.tex',
        tagline: 'Spatial Python',
        plainText: 'Python segment sol spatial LISA',
        metrics: { characters: 1000, lines: 30, bulletLikeLines: 20 }
      },
      {
        sourceId: 'cv-web',
        filename: 'CV_web.tex',
        sourcePath: 'CV_web.tex',
        tagline: 'Web',
        plainText: 'Angular web',
        metrics: { characters: 800, lines: 25, bulletLikeLines: 15 }
      },
      {
        sourceId: 'cv-data',
        filename: 'CV_data.tex',
        sourcePath: 'CV_data.tex',
        tagline: 'Data',
        plainText: 'Python data science',
        metrics: { characters: 900, lines: 28, bulletLikeLines: 18 }
      }
    ],
    workflowRules: { factualOnly: true },
    sourceDigest: 'digest',
    initializedAt: new Date('2026-07-19T00:00:00.000Z'),
    updatedAt: new Date('2026-07-19T01:00:00.000Z'),
    ...overrides
  } as unknown as CvAgentKnowledgeDocument;
}

function createService(
  modelOverrides: Partial<KnowledgeModelMock> = {},
  email = 'guillaume@example.test'
) {
  process.env.CV_AGENT_OWNER_EMAIL = 'guillaume@example.test';
  const users = { findById: jest.fn().mockResolvedValue({ email }) };
  const model: KnowledgeModelMock = {
    findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(document()) }),
    findOneAndUpdate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(document()) }),
    ...modelOverrides
  };
  return {
    service: new CvAgentKnowledgeService(
      model as unknown as Model<CvAgentKnowledgeDocument>,
      users as unknown as UsersService
    ),
    model,
    users
  };
}

describe('CvAgentKnowledgeService', () => {
  const originalEnv = { ...process.env };
  const roots: string[] = [];

  afterEach(() => {
    process.env = { ...originalEnv };
    while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
  });

  it('allows only the configured owner email', async () => {
    const allowed = createService();
    await expect(allowed.service.assertOwner(userId)).resolves.toBeUndefined();
    expect(allowed.users.findById).toHaveBeenCalledWith(userId);

    const denied = createService({}, 'other@example.test');
    await expect(denied.service.assertOwner(userId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(denied.service.assertOwner('invalid')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns an existing owner knowledge document and filters rejected facts', async () => {
    const { service, model } = createService();
    await expect(service.ensure(userId)).resolves.toEqual(expect.objectContaining({ sourceDigest: 'digest' }));
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();

    const context = await service.context(userId, 'Python spatial LISA');
    expect(context.memoryFacts).toEqual([{ fact_key: 'confirmed', status: 'confirmed' }]);
    expect(context.references).toHaveLength(3);
    expect(context.references[0]).toEqual(expect.objectContaining({ filename: 'CV_spatial.tex' }));
    expect(context.workflowRules).toEqual({ factualOnly: true });
  });

  it('summarizes the imported MongoDB knowledge', async () => {
    const { service } = createService();
    await expect(service.summary(userId)).resolves.toEqual(expect.objectContaining({
      ownerOnly: true,
      ownerEmail: 'guillaume@example.test',
      schemaVersion: 2,
      sourceDigest: 'digest',
      competencies: 2,
      experiences: 1,
      education: 1,
      projects: 1,
      researchOutputs: 1,
      memoryFacts: 2,
      historicalCvs: 3,
      sourceDocuments: 1,
      initializedAt: '2026-07-19T00:00:00.000Z',
      updatedAt: '2026-07-19T01:00:00.000Z'
    }));
  });

  it('imports decision data, facts, rules and every historical CV from a read-only source tree', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cv-agent-knowledge-'));
    roots.push(root);
    process.env.CV_AGENT_SOURCE_ROOT = root;
    mkdirSync(join(root, 'data'));
    mkdirSync(join(root, 'profile'));
    writeFileSync(join(root, 'data', 'guillaume_decision_profile.json'), JSON.stringify({
      competencies: { python: { decision: 'yes' } },
      experiences: [{ employer: 'CNES' }]
    }));
    writeFileSync(join(root, 'data', 'private_profile_seed_guillaume.json'), JSON.stringify({
      facts: [{ fact_key: 'email', value: 'guillaume@example.test', status: 'confirmed' }]
    }));
    writeFileSync(join(root, 'profile', 'skills.yaml'), 'python:\n  decision: yes\n');
    writeFileSync(join(root, 'README.md'), '# Agent CV\nRègles complètes');
    writeFileSync(join(root, 'CV_spatial.tex'), String.raw`\documentclass{altacv}
\tagline{Ingénieur logiciel spatial}
\begin{document}
\cvsection{Expérience}
\cvevent{Ingénieur}{CNES}{2023--2025}{Nice}
\begin{itemize}
\item Développement du segment sol LISA et validation scientifique.
\end{itemize}
\end{document}`);
    writeFileSync(join(root, 'CV_data.tex'), String.raw`\documentclass{altacv}
\tagline{Data scientist}
\begin{document}
\cvsection{Compétences}
Python et apprentissage automatique.
\end{document}`);
    writeFileSync(join(root, 'ignored.txt'), 'ignored');

    let storedUpdate: Record<string, unknown> | undefined;
    const stored = document();
    const { service, model } = createService({
      findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
      findOneAndUpdate: jest.fn().mockImplementation((_filter, update) => {
        storedUpdate = update;
        return { exec: jest.fn().mockResolvedValue(stored) };
      })
    });

    await expect(service.ensure(userId)).resolves.toBe(stored);
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ userId: expect.anything() }),
      expect.objectContaining({
        $set: expect.objectContaining({
          ownerEmail: 'guillaume@example.test',
          schemaVersion: 2,
          decisionProfile: expect.objectContaining({
            structured: expect.objectContaining({ competencies: expect.any(Object) }),
            sourceDocuments: expect.arrayContaining([
              expect.objectContaining({ sourcePath: 'README.md' }),
              expect.objectContaining({ sourcePath: 'profile/skills.yaml' })
            ])
          }),
          memoryFacts: [expect.objectContaining({ fact_key: 'email' })],
          historicalCvs: expect.arrayContaining([
            expect.objectContaining({ filename: 'CV_spatial.tex', tagline: 'Ingénieur logiciel spatial' }),
            expect.objectContaining({ filename: 'CV_data.tex', tagline: 'Data scientist' })
          ]),
          sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/)
        })
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    expect(storedUpdate).toBeDefined();
  });

  it('stores a deterministic empty import when the source directory is missing', async () => {
    process.env.CV_AGENT_SOURCE_ROOT = join(tmpdir(), 'missing-cv-agent-source');
    const { service, model } = createService({
      findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) })
    });
    await service.ensure(userId);
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({
          decisionProfile: expect.objectContaining({ importWarning: expect.stringContaining('not found') }),
          memoryFacts: [],
          historicalCvs: [],
          sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/)
        })
      }),
      expect.any(Object)
    );
  });
});
