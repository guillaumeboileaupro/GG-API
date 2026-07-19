import { Types } from 'mongoose';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';

describe('CvAgentKnowledgeService', () => {
  const userId = new Types.ObjectId().toString();
  const otherUserId = new Types.ObjectId().toString();

  it('returns only the document matching the authenticated user id', async () => {
    const exec = jest.fn().mockResolvedValue({
      version: 'v1',
      profile: { identity: { fullName: 'Guillaume' } },
      criteria: { geography: 'Nice' },
      memory: { facts: ['Python'] },
      workflow: { stages: ['analyze'] },
      historicalReferences: [{ sourcePattern: 'applications/**/CV*.tex' }]
    });
    const lean = jest.fn().mockReturnValue({ exec });
    const findOne = jest.fn().mockReturnValue({ lean });
    const model = { findOne } as never;
    const service = new CvAgentKnowledgeService(model);

    const result = await service.get(userId);

    expect(findOne).toHaveBeenCalledWith({ userId: new Types.ObjectId(userId) });
    expect(result?.version).toBe('v1');
    expect(findOne).not.toHaveBeenCalledWith({ userId: new Types.ObjectId(otherUserId) });
  });

  it('returns null when the user has no private knowledge document', async () => {
    const model = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) })
      })
    } as never;
    const service = new CvAgentKnowledgeService(model);

    await expect(service.get(otherUserId)).resolves.toBeNull();
  });

  it('upserts with userId as the unique ownership filter', async () => {
    const exec = jest.fn().mockResolvedValue({ acknowledged: true });
    const updateOne = jest.fn().mockReturnValue({ exec });
    const service = new CvAgentKnowledgeService({ updateOne } as never);
    const payload = {
      version: 'v1',
      profile: {},
      criteria: {},
      memory: {},
      workflow: {},
      historicalReferences: []
    };

    await service.upsert(userId, payload);

    expect(updateOne).toHaveBeenCalledWith(
      { userId: new Types.ObjectId(userId) },
      { $set: payload },
      { upsert: true }
    );
  });
});
