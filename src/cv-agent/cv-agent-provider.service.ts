import { Injectable, ServiceUnavailableException } from '@nestjs/common';

type JsonRecord = Record<string, unknown>;

type ModelOption = {
  provider: string;
  model: string;
  label: string;
  keyEnv: string;
  baseUrl?: string;
  free: boolean;
  recommended: boolean;
  experimental: boolean;
  note: string;
};

type FetchResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
};

const DEFAULT_PROVIDER = 'gemini';
const DEFAULT_MODEL = 'gemini-3.5-flash';

const MODEL_OPTIONS: readonly ModelOption[] = [
  { provider: 'gemini', model: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', keyEnv: 'GEMINI_API_KEY', free: true, recommended: true, experimental: false, note: 'Gratuit par défaut; grand contexte; recommandé pour le CV Agent.' },
  { provider: 'gemini', model: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', keyEnv: 'GEMINI_API_KEY', free: true, recommended: false, experimental: false, note: 'Gratuit; plus léger et rapide.' },
  { provider: 'gemini', model: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview', keyEnv: 'GEMINI_API_KEY', free: true, recommended: false, experimental: true, note: 'Gratuit; modèle preview susceptible d’évoluer.' },
  { provider: 'groq', model: 'openai/gpt-oss-120b', label: 'Groq · GPT-OSS 120B', keyEnv: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1', free: true, recommended: false, experimental: false, note: 'Plan gratuit Groq; structured outputs supportés.' },
  { provider: 'groq', model: 'openai/gpt-oss-20b', label: 'Groq · GPT-OSS 20B', keyEnv: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1', free: true, recommended: false, experimental: false, note: 'Plan gratuit Groq; plus léger.' },
  { provider: 'groq', model: 'llama-3.3-70b-versatile', label: 'Groq · Llama 3.3 70B Versatile', keyEnv: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1', free: true, recommended: false, experimental: false, note: 'Plan gratuit Groq.' },
  { provider: 'groq', model: 'meta-llama/llama-4-scout-17b-16e-instruct', label: 'Groq · Llama 4 Scout', keyEnv: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1', free: true, recommended: false, experimental: false, note: 'Plan gratuit Groq; contexte adapté aux prompts volumineux.' },
  { provider: 'groq', model: 'qwen/qwen3-32b', label: 'Groq · Qwen 3 32B', keyEnv: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1', free: true, recommended: false, experimental: false, note: 'Plan gratuit Groq.' },
  { provider: 'groq', model: 'qwen/qwen3.6-27b', label: 'Groq · Qwen 3.6 27B', keyEnv: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1', free: true, recommended: false, experimental: false, note: 'Plan gratuit Groq.' },
  { provider: 'groq', model: 'llama-3.1-8b-instant', label: 'Groq · Llama 3.1 8B Instant', keyEnv: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1', free: true, recommended: false, experimental: false, note: 'Très rapide, moins adapté à la rédaction finale complexe.' },
  { provider: 'openrouter', model: 'openrouter/free', label: 'OpenRouter · Free Models Router', keyEnv: 'OPENROUTER_API_KEY', baseUrl: 'https://openrouter.ai/api/v1', free: true, recommended: false, experimental: false, note: 'Route vers un modèle gratuit compatible.' },
  { provider: 'cerebras', model: 'gpt-oss-120b', label: 'Cerebras · GPT-OSS 120B', keyEnv: 'CEREBRAS_API_KEY', baseUrl: 'https://api.cerebras.ai/v1', free: true, recommended: false, experimental: false, note: 'API gratuite Cerebras.' },
  { provider: 'cerebras', model: 'gemma-4-31b', label: 'Cerebras · Gemma 4 31B Preview', keyEnv: 'CEREBRAS_API_KEY', baseUrl: 'https://api.cerebras.ai/v1', free: true, recommended: false, experimental: true, note: 'Preview susceptible d’être retirée.' },
  { provider: 'cerebras', model: 'zai-glm-4.7', label: 'Cerebras · GLM 4.7 Preview', keyEnv: 'CEREBRAS_API_KEY', baseUrl: 'https://api.cerebras.ai/v1', free: true, recommended: false, experimental: true, note: 'Preview susceptible d’être retirée.' },
  { provider: 'mistral', model: 'mistral-small-latest', label: 'Mistral · Small latest', keyEnv: 'MISTRAL_API_KEY', baseUrl: 'https://api.mistral.ai/v1', free: true, recommended: false, experimental: false, note: 'Mistral Free mode selon le compte.' },
  { provider: 'github', model: 'openai/gpt-4.1', label: 'GitHub Models · GPT-4.1', keyEnv: 'GITHUB_MODELS_TOKEN', baseUrl: 'https://models.github.ai/inference', free: true, recommended: false, experimental: true, note: 'API gratuite de prototypage; contexte limité.' },
  { provider: 'openai', model: 'gpt-5.5', label: 'OpenAI · GPT-5.5', keyEnv: 'OPENAI_API_KEY', free: false, recommended: false, experimental: false, note: 'API payante; conservée comme option.' }
];

@Injectable()
export class CvAgentProviderService {
  models() {
    return {
      active_selector: this.activeSelector(),
      options: MODEL_OPTIONS.map((option) => ({
        selector: this.selector(option),
        provider: option.provider,
        model: option.model,
        label: option.label,
        key_env: option.keyEnv,
        configured: Boolean(this.apiKey(option)),
        free: option.free,
        recommended: option.recommended,
        experimental: option.experimental,
        note: option.note
      }))
    };
  }

  async parseStructured<T>(input: {
    selector?: string;
    schemaName: string;
    schema: JsonRecord;
    system: string;
    value: JsonRecord;
  }): Promise<{ payload: T; selector: string }> {
    const option = this.option(input.selector);
    const key = this.requireApiKey(option);
    const user = `${JSON.stringify(input.value)}\n\nJSON SCHEMA À RESPECTER :\n${JSON.stringify(input.schema)}`;
    const system = `${input.system}\n\nRÉPONSE STRUCTURÉE OBLIGATOIRE : réponds uniquement avec un objet JSON valide respectant exactement le JSON Schema demandé. Aucun Markdown ni texte avant ou après le JSON.`;

    let raw: string;
    if (option.provider === 'gemini') {
      raw = await this.callGemini(option, key, system, user, input.schema);
    } else if (option.provider === 'openai') {
      raw = await this.callOpenAi(option, key, system, user, input.schemaName, input.schema);
    } else {
      raw = await this.callCompatible(option, key, system, user, input.schemaName, input.schema);
    }

    try {
      const parsed = JSON.parse(this.stripCodeFence(raw)) as T;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid');
      return { payload: parsed, selector: this.selector(option) };
    } catch {
      throw new ServiceUnavailableException('cv_agent_provider_invalid_json');
    }
  }

  private activeSelector(): string {
    const provider = (process.env.CV_AGENT_PROVIDER || DEFAULT_PROVIDER).trim().toLowerCase() || DEFAULT_PROVIDER;
    const model = (process.env.CV_AGENT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
    return `${provider}:${model}`;
  }

  private option(selector?: string): ModelOption {
    const selected = (selector || this.activeSelector()).trim();
    const option = MODEL_OPTIONS.find((candidate) => this.selector(candidate) === selected);
    if (!option) throw new ServiceUnavailableException('cv_agent_model_unknown');
    return option;
  }

  private selector(option: ModelOption): string {
    return `${option.provider}:${option.model}`;
  }

  private apiKey(option: ModelOption): string {
    return (process.env[option.keyEnv] || '').trim();
  }

  private requireApiKey(option: ModelOption): string {
    const key = this.apiKey(option);
    if (!key) throw new ServiceUnavailableException('cv_agent_provider_not_configured');
    return key;
  }

  private async callGemini(option: ModelOption, key: string, system: string, user: string, schema: JsonRecord): Promise<string> {
    const response = await this.fetchJson(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(option.model)}:generateContent?key=${encodeURIComponent(key)}`,
      {
        contents: [{ role: 'user', parts: [{ text: `INSTRUCTIONS SYSTÈME :\n${system}\n\nREQUÊTE :\n${user}` }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: schema
        }
      },
      {}
    );
    const candidate = this.asRecordArray(this.asRecord(response).candidates)[0];
    const content = this.asRecord(candidate?.content);
    const part = this.asRecordArray(content.parts)[0];
    const text = this.asString(part?.text);
    if (!text) throw new ServiceUnavailableException('cv_agent_provider_empty');
    return text;
  }

  private async callOpenAi(option: ModelOption, key: string, system: string, user: string, schemaName: string, schema: JsonRecord): Promise<string> {
    const response = await this.fetchJson(
      'https://api.openai.com/v1/responses',
      {
        model: option.model,
        input: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        text: {
          format: {
            type: 'json_schema',
            name: this.schemaName(schemaName),
            strict: false,
            schema
          }
        }
      },
      { authorization: `Bearer ${key}` }
    );
    const record = this.asRecord(response);
    const direct = this.asString(record.output_text);
    if (direct) return direct;
    for (const output of this.asRecordArray(record.output)) {
      for (const content of this.asRecordArray(output.content)) {
        const text = this.asString(content.text);
        if (text) return text;
      }
    }
    throw new ServiceUnavailableException('cv_agent_provider_empty');
  }

  private async callCompatible(option: ModelOption, key: string, system: string, user: string, schemaName: string, schema: JsonRecord): Promise<string> {
    const url = `${option.baseUrl}/chat/completions`;
    const baseBody = {
      model: option.model,
      temperature: 0.1,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ]
    };
    const headers: Record<string, string> = { authorization: `Bearer ${key}` };
    if (option.provider === 'openrouter') {
      headers['http-referer'] = 'https://gg-project.local';
      headers['x-title'] = 'GG-Project CV Agent';
    }

    let response: unknown;
    try {
      response = await this.fetchJson(url, {
        ...baseBody,
        response_format: {
          type: 'json_schema',
          json_schema: { name: this.schemaName(schemaName), strict: false, schema }
        }
      }, headers);
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error;
      response = await this.fetchJson(url, { ...baseBody, response_format: { type: 'json_object' } }, headers);
    }

    const choice = this.asRecordArray(this.asRecord(response).choices)[0];
    const message = this.asRecord(choice?.message);
    const content = this.asString(message.content);
    if (!content) throw new ServiceUnavailableException('cv_agent_provider_empty');
    return content;
  }

  private async fetchJson(url: string, body: JsonRecord, headers: Record<string, string>): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90_000);
    try {
      const response = (await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: controller.signal
      })) as unknown as FetchResponse;
      if (!response.ok) {
        const detail = (await response.text()).trim();
        throw new ServiceUnavailableException(detail ? 'cv_agent_provider_failed' : `cv_agent_provider_http_${response.status}`);
      }
      return await response.json();
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('cv_agent_provider_failed');
    } finally {
      clearTimeout(timeout);
    }
  }

  private schemaName(value: string): string {
    return value.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase().slice(0, 64) || 'structured_response';
  }

  private stripCodeFence(value: string): string {
    const trimmed = value.trim();
    const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    return match?.[1]?.trim() || trimmed;
  }

  private asRecord(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
  }

  private asRecordArray(value: unknown): JsonRecord[] {
    return Array.isArray(value) ? value.map((item) => this.asRecord(item)).filter((item) => Object.keys(item).length > 0) : [];
  }

  private asString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }
}
