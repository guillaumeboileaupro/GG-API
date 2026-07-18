import { Injectable, ServiceUnavailableException } from '@nestjs/common';

type JsonRecord = Record<string, unknown>;

export type CvAgentModelOption = {
  selector: string;
  provider: string;
  model: string;
  label: string;
  key_env: string;
  configured: boolean;
  free: boolean;
  recommended: boolean;
  experimental: boolean;
  note: string;
};

export type CvAgentRemoteMessage = {
  id?: number;
  role: 'user' | 'assistant';
  content: string;
  created_at?: string;
  createdAt?: string;
};

export type CvAgentRemoteQuestion = {
  source: 'deterministic' | 'llm';
  question_id: number | null;
  question: string;
  rationale: string;
  requirement: string | null;
};

export type CvAgentRemoteRun = {
  run_id: string;
  selector: string;
  variant: string;
  job: JsonRecord;
  match: JsonRecord;
  brief: JsonRecord;
  questions: CvAgentRemoteQuestion[];
  draft: JsonRecord | null;
  fact_check: JsonRecord | null;
  writer_sources: string[];
  documents: Array<{
    kind: 'cv' | 'letter';
    warnings: string[];
    auto_fixes: string[];
    download_ready: boolean;
  }>;
  validated: boolean;
};

@Injectable()
export class CvAgentClientService {
  models() {
    return this.callJson<{ active_selector: string; options: CvAgentModelOption[] }>('/v1/models');
  }

  session() {
    return this.callJson<{ messages: CvAgentRemoteMessage[] }>('/v1/chat');
  }

  chat(message: string, selector?: string, runId?: string) {
    return this.callJson<{ messages: CvAgentRemoteMessage[]; model: string }>('/v1/chat', {
      method: 'POST',
      body: { message, selector, run_id: runId }
    });
  }

  clearSession() {
    return this.callJson<{ messages: CvAgentRemoteMessage[] }>('/v1/chat', { method: 'DELETE' });
  }

  analyze(input: { offerText: string; selector?: string; variant?: string }) {
    return this.callJson<CvAgentRemoteRun>('/v1/applications/analyze', {
      method: 'POST',
      body: {
        offer_text: input.offerText,
        selector: input.selector,
        variant: input.variant || 'auto'
      }
    });
  }

  answer(
    runId: string,
    input: {
      selector?: string;
      answers: Array<{ questionId?: number; question: string; answer: string }>;
    }
  ) {
    return this.callJson<CvAgentRemoteRun>(`/v1/applications/${encodeURIComponent(runId)}/answers`, {
      method: 'POST',
      body: {
        selector: input.selector,
        answers: input.answers.map((item) => ({
          question_id: item.questionId,
          question: item.question,
          answer: item.answer
        }))
      }
    });
  }

  generate(
    runId: string,
    input: {
      selector?: string;
      cvLang: 'fr' | 'en';
      includeLetter: boolean;
      letterLang: 'fr' | 'en';
    }
  ) {
    return this.callJson<CvAgentRemoteRun>(`/v1/applications/${encodeURIComponent(runId)}/generate`, {
      method: 'POST',
      body: {
        confirmed: true,
        selector: input.selector,
        cv_lang: input.cvLang,
        include_letter: input.includeLetter,
        letter_lang: input.letterLang
      }
    });
  }

  revise(
    runId: string,
    input: {
      instruction: string;
      selector?: string;
      cvLang: 'fr' | 'en';
      includeLetter: boolean;
      letterLang: 'fr' | 'en';
    }
  ) {
    return this.callJson<CvAgentRemoteRun>(`/v1/applications/${encodeURIComponent(runId)}/revise`, {
      method: 'POST',
      body: {
        instruction: input.instruction,
        selector: input.selector,
        cv_lang: input.cvLang,
        include_letter: input.includeLetter,
        letter_lang: input.letterLang
      }
    });
  }

  proposePublicProfile(input: { currentProfile: JsonRecord; instruction: string; selector?: string }) {
    return this.callJson<{ summary: string; profile: JsonRecord }>('/v1/public-profile/propose', {
      method: 'POST',
      body: {
        current_profile: input.currentProfile,
        instruction: input.instruction,
        selector: input.selector
      }
    });
  }

  download(runId: string, kind: 'cv' | 'letter') {
    return this.callBuffer(`/v1/applications/${encodeURIComponent(runId)}/documents/${kind}`);
  }

  private async callJson<T>(
    path: string,
    options: { method?: string; body?: JsonRecord } = {}
  ): Promise<T> {
    const response = await this.request(path, options);
    try {
      return (await response.json()) as T;
    } catch {
      throw new ServiceUnavailableException('cv_agent_service_invalid_json');
    }
  }

  private async callBuffer(path: string): Promise<Buffer> {
    const response = await this.request(path);
    return Buffer.from(await response.arrayBuffer());
  }

  private async request(
    path: string,
    options: { method?: string; body?: JsonRecord } = {}
  ): Promise<Response> {
    const serviceUrl = (process.env.CV_AGENT_SERVICE_URL || 'http://cv-agent:8090').trim().replace(/\/$/, '');
    const token = (process.env.CV_AGENT_INTERNAL_TOKEN || '').trim();
    if (!token) throw new ServiceUnavailableException('cv_agent_internal_token_missing');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 180_000);
    try {
      const response = await fetch(`${serviceUrl}${path}`, {
        method: options.method || 'GET',
        headers: {
          'content-type': 'application/json',
          'x-cv-agent-token': token
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: controller.signal
      });
      if (!response.ok) {
        const detail = (await response.text()).trim();
        throw new ServiceUnavailableException(detail || `cv_agent_service_http_${response.status}`);
      }
      return response;
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('cv_agent_service_unavailable');
    } finally {
      clearTimeout(timeout);
    }
  }
}
