import { CvService } from '../cv/cv.service';
import { UsersService } from '../users/users.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentPrivateProfileBootstrap } from './cv-agent-private-profile.bootstrap';

describe('CvAgentPrivateProfileBootstrap', () => {
  const owner = { id: '507f1f77bcf86cd799439011', email: 'guillaume@example.test' };
  const users = { findByEmail: jest.fn() };
  const cv = {
    getHelperProfile: jest.fn(),
    saveHelperProfile: jest.fn()
  };
  const knowledge = {
    get: jest.fn(),
    upsert: jest.fn()
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CV_AGENT_PRIVATE_OWNER_EMAIL = owner.email;
    users.findByEmail.mockResolvedValue(owner);
    cv.getHelperProfile.mockResolvedValue({ profile: { identity: { email: owner.email } } });
    cv.saveHelperProfile.mockResolvedValue({ ok: true });
    knowledge.get.mockResolvedValue(null);
    knowledge.upsert.mockResolvedValue(undefined);
  });

  afterEach(() => {
    delete process.env.CV_AGENT_PRIVATE_OWNER_EMAIL;
  });

  it('seeds static private knowledge only when no imported archive knowledge exists', async () => {
    const bootstrap = new CvAgentPrivateProfileBootstrap(
      users as unknown as UsersService,
      cv as unknown as CvService,
      knowledge as unknown as CvAgentKnowledgeService
    );

    await bootstrap.onModuleInit();

    expect(knowledge.upsert).toHaveBeenCalledWith(owner.id, expect.objectContaining({
      version: expect.any(String),
      profile: expect.any(Object),
      criteria: expect.any(Object),
      memory: expect.any(Object)
    }));
  });

  it('does not overwrite Mongo knowledge imported from a local archive on restart', async () => {
    knowledge.get.mockResolvedValue({
      version: 'local-archive:abc123',
      profile: { importedProfile: { competencies: { python: {} } } },
      criteria: {},
      memory: { importedArchive: { archiveName: 'Resume_guillaume_boileau_phd.zip' } },
      workflow: {},
      historicalReferences: []
    });
    const bootstrap = new CvAgentPrivateProfileBootstrap(
      users as unknown as UsersService,
      cv as unknown as CvService,
      knowledge as unknown as CvAgentKnowledgeService
    );

    await bootstrap.onModuleInit();

    expect(knowledge.upsert).not.toHaveBeenCalled();
    expect(cv.saveHelperProfile).toHaveBeenCalled();
  });
});
