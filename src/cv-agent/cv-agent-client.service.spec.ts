import { ServiceUnavailableException } from '@nestjs/common';
import { CvAgentClientService } from './cv-agent-client.service';

function jsonResponse(value: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => value,
    text: async () => (typeof value === 'string' ? value : JSON.stringify(value)),
    arrayBuffer: async () => new TextEncoder().encode('pdf').buffer
  } as unknown as Response;
}

describe('CvAgentClientService', () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.CV_AGENT_SERVICE_URL = 'http://cv-agent:8090/';
    process.env.CV_AGENT_INTERNAL_TOKEN = 'internal-secret';
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('uses the internal token and normalizes the service URL', async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse({ messages: [] })) as unknown as typeof fetch;
    const service = new CvAgentClientService();

    await service.session();

    expect(global.fetch).toHaveBeenCalledWith(
      'http://cv-agent:8090/v1/chat',
      expect.objectContaining({
        headers: expect.objectContaining({ 'x-cv-agent-token': 'internal-secret' })
      })
    );
  });

  it('maps every workflow request to the CV service contract', async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse({ run_id: 'run-1' })) as unknown as typeof fetch;
    const service = new CvAgentClientService();

    await service.models();
    await service.chat('Bonjour', 'gemini:model', 'run-1');
    await service.clearSession();
    await service.analyze({ offerText: 'x'.repeat(60), selector: 'gemini:model', variant: 'auto' });
    await service.answer('run-1', {
      selector: 'gemini:model',
      answers: [{ questionId: 4, question: 'Question', answer: 'Réponse' }]
    });
    await service.generate('run-1', {
      selector: 'gemini:model',
      cvLang: 'fr',
      includeLetter: true,
      letterLang: 'en'
    });
    await service.revise('run-1', {
      instruction: 'Insiste sur le signal',
      selector: 'gemini:model',
      cvLang: 'fr',
      includeLetter: true,
      letterLang: 'en'
    });
    await service.proposePublicProfile({ currentProfile: {}, instruction: 'Actualise', selector: 'gemini:model' });

    expect(global.fetch).toHaveBeenCalledWith(
      'http://cv-agent:8090/v1/applications/run-1/generate',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          confirmed: true,
          selector: 'gemini:model',
          cv_lang: 'fr',
          include_letter: true,
          letter_lang: 'en'
        })
      })
    );
  });

  it('downloads a PDF buffer from the CV service', async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse({})) as unknown as typeof fetch;
    const result = await new CvAgentClientService().download('run-1', 'cv');
    expect(result.toString()).toBe('pdf');
  });

  it('requires the internal service token', async () => {
    delete process.env.CV_AGENT_INTERNAL_TOKEN;
    await expect(new CvAgentClientService().session()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('preserves an explicit service error body', async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse('provider missing', false, 422)) as unknown as typeof fetch;
    await expect(new CvAgentClientService().session()).rejects.toMatchObject({ message: 'provider missing' });
  });

  it('converts network and invalid JSON failures into controlled errors', async () => {
    global.fetch = jest.fn().mockRejectedValueOnce(new Error('network')) as unknown as typeof fetch;
    await expect(new CvAgentClientService().session()).rejects.toMatchObject({ message: 'cv_agent_service_unavailable' });

    global.fetch = jest.fn().mockResolvedValue({
      ...jsonResponse({}),
      json: async () => {
        throw new Error('invalid');
      }
    }) as unknown as typeof fetch;
    await expect(new CvAgentClientService().session()).rejects.toMatchObject({ message: 'cv_agent_service_invalid_json' });
  });
});
