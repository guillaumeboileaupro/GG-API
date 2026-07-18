import { ServiceUnavailableException } from '@nestjs/common';
import { CvAgentProviderService } from './cv-agent-provider.service';

function response(value: unknown, ok = true, status = 200, text?: string): Response {
  return {
    ok,
    status,
    json: async () => value,
    text: async () => text ?? (typeof value === 'string' ? value : JSON.stringify(value))
  } as unknown as Response;
}

const schema = {
  type: 'object',
  required: ['answer'],
  properties: { answer: { type: 'string' } }
};

describe('CvAgentProviderService', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;
  let service: CvAgentProviderService;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.CV_AGENT_PROVIDER;
    delete process.env.CV_AGENT_MODEL;
    service = new CvAgentProviderService();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('exposes the repository model registry and configuration state', () => {
    process.env.GEMINI_API_KEY = 'gemini-key';
    const result = service.models();
    expect(result.active_selector).toBe('gemini:gemini-3.5-flash');
    expect(result.options).toEqual(expect.arrayContaining([
      expect.objectContaining({ selector: 'gemini:gemini-3.5-flash', configured: true, recommended: true }),
      expect.objectContaining({ selector: 'openai:gpt-5.5', configured: false, free: false })
    ]));
  });

  it('uses an explicitly configured active selector', () => {
    process.env.CV_AGENT_PROVIDER = 'groq';
    process.env.CV_AGENT_MODEL = 'llama-3.3-70b-versatile';
    expect(service.models().active_selector).toBe('groq:llama-3.3-70b-versatile');
  });

  it('rejects unknown models and missing provider keys', async () => {
    await expect(service.parseStructured({ selector: 'unknown:model', schemaName: 'test', schema, system: 'System', value: {} }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.parseStructured({ selector: 'gemini:gemini-3.5-flash', schemaName: 'test', schema, system: 'System', value: {} }))
      .rejects.toMatchObject({ message: 'cv_agent_provider_not_configured' });
  });

  it('calls Gemini with a response schema and parses fenced JSON', async () => {
    process.env.GEMINI_API_KEY = 'gemini-key';
    global.fetch = jest.fn().mockResolvedValue(response({
      candidates: [{ content: { parts: [{ text: '```json\n{"answer":"ok"}\n```' }] } }]
    })) as unknown as typeof fetch;

    const result = await service.parseStructured<{ answer: string }>({
      selector: 'gemini:gemini-3.5-flash', schemaName: 'My Schema', schema, system: 'System', value: { input: true }
    });

    expect(result).toEqual({ payload: { answer: 'ok' }, selector: 'gemini:gemini-3.5-flash' });
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('generativelanguage.googleapis.com'),
      expect.objectContaining({ body: expect.stringContaining('responseSchema') })
    );
  });

  it('rejects empty Gemini output and malformed provider JSON', async () => {
    process.env.GEMINI_API_KEY = 'key';
    global.fetch = jest.fn().mockResolvedValueOnce(response({ candidates: [] })) as unknown as typeof fetch;
    await expect(service.parseStructured({ selector: 'gemini:gemini-3.5-flash', schemaName: 'x', schema, system: 'x', value: {} }))
      .rejects.toMatchObject({ message: 'cv_agent_provider_empty' });

    global.fetch = jest.fn().mockResolvedValueOnce(response({ candidates: [{ content: { parts: [{ text: 'not-json' }] } }] })) as unknown as typeof fetch;
    await expect(service.parseStructured({ selector: 'gemini:gemini-3.5-flash', schemaName: 'x', schema, system: 'x', value: {} }))
      .rejects.toMatchObject({ message: 'cv_agent_provider_invalid_json' });
  });

  it('uses OpenAI Responses structured output, including nested output text', async () => {
    process.env.OPENAI_API_KEY = 'openai-key';
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ output_text: '{"answer":"direct"}' }))
      .mockResolvedValueOnce(response({ output: [{ content: [{ text: '{"answer":"nested"}' }] }] })) as unknown as typeof fetch;

    await expect(service.parseStructured<{ answer: string }>({ selector: 'openai:gpt-5.5', schemaName: 'A/B', schema, system: 's', value: {} }))
      .resolves.toEqual({ payload: { answer: 'direct' }, selector: 'openai:gpt-5.5' });
    await expect(service.parseStructured<{ answer: string }>({ selector: 'openai:gpt-5.5', schemaName: 'A/B', schema, system: 's', value: {} }))
      .resolves.toEqual({ payload: { answer: 'nested' }, selector: 'openai:gpt-5.5' });
    expect(global.fetch).toHaveBeenCalledWith('https://api.openai.com/v1/responses', expect.objectContaining({
      headers: expect.objectContaining({ authorization: 'Bearer openai-key' }),
      body: expect.stringContaining('a_b')
    }));
  });

  it('rejects an empty OpenAI response', async () => {
    process.env.OPENAI_API_KEY = 'openai-key';
    global.fetch = jest.fn().mockResolvedValue(response({ output: [] })) as unknown as typeof fetch;
    await expect(service.parseStructured({ selector: 'openai:gpt-5.5', schemaName: 'x', schema, system: 's', value: {} }))
      .rejects.toMatchObject({ message: 'cv_agent_provider_empty' });
  });

  it('calls compatible providers with JSON schema and falls back to json_object', async () => {
    process.env.GROQ_API_KEY = 'groq-key';
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ choices: [{ message: { content: '{"answer":"strict"}' } }] }))
      .mockResolvedValueOnce(response({}, false, 400, 'unsupported'))
      .mockResolvedValueOnce(response({ choices: [{ message: { content: '{"answer":"fallback"}' } }] })) as unknown as typeof fetch;

    await expect(service.parseStructured<{ answer: string }>({ selector: 'groq:openai/gpt-oss-120b', schemaName: 'strict', schema, system: 's', value: {} }))
      .resolves.toEqual({ payload: { answer: 'strict' }, selector: 'groq:openai/gpt-oss-120b' });
    await expect(service.parseStructured<{ answer: string }>({ selector: 'groq:openai/gpt-oss-120b', schemaName: 'fallback', schema, system: 's', value: {} }))
      .resolves.toEqual({ payload: { answer: 'fallback' }, selector: 'groq:openai/gpt-oss-120b' });
    const thirdCall = (global.fetch as jest.Mock).mock.calls[2][1];
    expect(thirdCall.body).toContain('json_object');
  });

  it('adds OpenRouter identification headers and rejects empty compatible output', async () => {
    process.env.OPENROUTER_API_KEY = 'router-key';
    global.fetch = jest.fn().mockResolvedValue(response({ choices: [{ message: { content: '' } }] })) as unknown as typeof fetch;
    await expect(service.parseStructured({ selector: 'openrouter:openrouter/free', schemaName: 'x', schema, system: 's', value: {} }))
      .rejects.toMatchObject({ message: 'cv_agent_provider_empty' });
    expect(global.fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      headers: expect.objectContaining({ 'http-referer': 'https://gg-project.local', 'x-title': 'GG-Project CV Agent' })
    }));
  });

  it('maps HTTP, network and timeout failures to controlled errors', async () => {
    process.env.GEMINI_API_KEY = 'key';
    global.fetch = jest.fn().mockResolvedValueOnce(response({}, false, 503, '')) as unknown as typeof fetch;
    await expect(service.parseStructured({ selector: 'gemini:gemini-3.5-flash', schemaName: 'x', schema, system: 's', value: {} }))
      .rejects.toMatchObject({ message: 'cv_agent_provider_http_503' });

    global.fetch = jest.fn().mockRejectedValueOnce(new Error('network')) as unknown as typeof fetch;
    await expect(service.parseStructured({ selector: 'gemini:gemini-3.5-flash', schemaName: 'x', schema, system: 's', value: {} }))
      .rejects.toMatchObject({ message: 'cv_agent_provider_failed' });

    jest.useFakeTimers();
    global.fetch = jest.fn().mockImplementation((_url: string, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    })) as unknown as typeof fetch;
    const pending = service.parseStructured({ selector: 'gemini:gemini-3.5-flash', schemaName: 'x', schema, system: 's', value: {} });
    jest.advanceTimersByTime(90_000);
    await expect(pending).rejects.toMatchObject({ message: 'cv_agent_provider_failed' });
  });
});
