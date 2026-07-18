import { ServiceUnavailableException } from '@nestjs/common';
import { CvAgentClientService } from './cv-agent-client.service';

function response(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    arrayBuffer: async () => new ArrayBuffer(0)
  } as unknown as Response;
}

describe('CvAgentClientService fallback paths', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.CV_AGENT_INTERNAL_TOKEN = 'internal-secret';
    process.env.CV_AGENT_SERVICE_URL = 'http://custom-agent:8090';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('uses the automatic variant when analysis does not provide one', async () => {
    global.fetch = jest.fn().mockResolvedValue(response({ run_id: 'run-1' })) as unknown as typeof fetch;

    await new CvAgentClientService().analyze({ offerText: 'x'.repeat(60) });

    expect(global.fetch).toHaveBeenCalledWith(
      'http://custom-agent:8090/v1/applications/analyze',
      expect.objectContaining({
        body: JSON.stringify({ offer_text: 'x'.repeat(60), variant: 'auto' })
      })
    );
  });

  it('uses the private Docker service URL by default', async () => {
    delete process.env.CV_AGENT_SERVICE_URL;
    global.fetch = jest.fn().mockResolvedValue(response({ messages: [] })) as unknown as typeof fetch;

    await new CvAgentClientService().session();

    expect(global.fetch).toHaveBeenCalledWith(
      'http://cv-agent:8090/v1/chat',
      expect.any(Object)
    );
  });

  it('uses the HTTP status when an error response has no detail', async () => {
    global.fetch = jest.fn().mockResolvedValue(response('', false, 503)) as unknown as typeof fetch;

    await expect(new CvAgentClientService().session()).rejects.toMatchObject({
      message: 'cv_agent_service_http_503'
    });
  });

  it('aborts a request after the internal timeout', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn().mockImplementation((_url: string, options: RequestInit) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })
    ) as unknown as typeof fetch;

    const request = new CvAgentClientService().session();
    jest.advanceTimersByTime(180_000);

    await expect(request).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(request).rejects.toMatchObject({ message: 'cv_agent_service_unavailable' });
  });
});
