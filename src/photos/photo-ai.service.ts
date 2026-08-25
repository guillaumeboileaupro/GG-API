import { Injectable } from '@nestjs/common';
import { promises as fs } from 'fs';
import { basename } from 'path';
import { appConfig } from '../common/config';

export type PhotoAiKeywordScore = {
  label: string;
  score: number;
};

export type PhotoAiAnalysisResult = {
  keywords: PhotoAiKeywordScore[];
  caption: string;
  source: string;
};

type AnalyzeInput = {
  filePath: string;
  filename?: string;
  description?: string;
  locationName?: string;
  candidateKeywords?: string[];
};

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'the',
  'of',
  'for',
  'to',
  'in',
  'on',
  'at',
  'with',
  'without',
  'from',
  'by',
  'de',
  'du',
  'des',
  'la',
  'le',
  'les',
  'un',
  'une',
  'et',
  'ou',
  'au',
  'aux',
  'dans',
  'sur',
  'sous',
  'photo',
  'image',
  'img',
  'dsc',
  'jpg',
  'jpeg',
  'png'
]);

@Injectable()
export class PhotoAiService {
  async analyze(input: AnalyzeInput): Promise<PhotoAiAnalysisResult> {
    const normalizedKeywords = this.normalizeKeywords(input.candidateKeywords ?? []);
    const remoteResult = await this.tryRemoteAnalyze(input, normalizedKeywords);
    if (remoteResult) {
      return remoteResult;
    }
    return this.buildFallback(input, normalizedKeywords);
  }

  private async tryRemoteAnalyze(
    input: AnalyzeInput,
    candidateKeywords: string[]
  ): Promise<PhotoAiAnalysisResult | null> {
    const baseUrl = (appConfig.photoAiServiceUrl || '').trim();
    if (!baseUrl) {
      return null;
    }

    let imageBase64 = '';
    try {
      const raw = await fs.readFile(input.filePath);
      imageBase64 = raw.toString('base64');
    } catch {
      return null;
    }

    const url = `${baseUrl.replace(/\/+$/, '')}/analyze`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(300, appConfig.photoAiTimeoutMs || 5000));

    try {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (appConfig.photoAiServiceToken) {
        headers['x-internal-token'] = appConfig.photoAiServiceToken;
      }

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageBase64,
          filename: input.filename || basename(input.filePath),
          description: input.description || '',
          locationName: input.locationName || '',
          candidateKeywords
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        return null;
      }
      const payload = (await response.json()) as Record<string, JsonValue>;
      const keywords = this.parseRemoteKeywords(payload);
      const caption = this.safeText(payload.caption) || this.safeText(payload.description) || '';
      if (!keywords.length && !caption) {
        return null;
      }
      return {
        keywords,
        caption,
        source: this.safeText(payload.source) || 'pytorch'
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  private parseRemoteKeywords(payload: Record<string, JsonValue>): PhotoAiKeywordScore[] {
    const direct = this.toKeywordArray(payload.keywords);
    if (direct.length) return direct;

    const labels = this.toStringArray(payload.labels).map((label, index) => ({
      label,
      score: Number((0.8 - index * 0.05).toFixed(4))
    }));
    return labels.slice(0, 20);
  }

  private toKeywordArray(value: JsonValue): PhotoAiKeywordScore[] {
    if (!Array.isArray(value)) return [];
    const parsed = value
      .map((item) => {
        if (typeof item === 'string') {
          return { label: item, score: 0.7 };
        }
        if (!item || typeof item !== 'object') return null;
        const source = item as Record<string, JsonValue>;
        const label = this.safeText(source.label) || this.safeText(source.keyword) || this.safeText(source.name);
        if (!label) return null;
        const numericScore = this.safeNumber(source.score) ?? this.safeNumber(source.confidence) ?? 0.6;
        return {
          label,
          score: this.clampScore(numericScore)
        };
      })
      .filter((entry): entry is PhotoAiKeywordScore => Boolean(entry));
    return this.uniqueKeywords(parsed).slice(0, 20);
  }

  private buildFallback(input: AnalyzeInput, candidateKeywords: string[]): PhotoAiAnalysisResult {
    const filename = input.filename || basename(input.filePath);
    const corpus = [
      filename,
      input.description || '',
      input.locationName || ''
    ]
      .join(' ')
      .trim();
    const normalizedCorpus = this.normalizeText(corpus);
    const corpusTokens = this.tokenize(corpus);
    const matches = new Map<string, number>();

    candidateKeywords.forEach((keyword) => {
      const normalized = this.normalizeText(keyword);
      if (!normalized) return;
      if (normalizedCorpus.includes(normalized)) {
        matches.set(keyword, 0.95);
        return;
      }
      if (corpusTokens.some((token) => token.includes(normalized) || normalized.includes(token))) {
        matches.set(keyword, 0.72);
      }
    });

    const topTokens = corpusTokens.filter((token) => token.length >= 3).slice(0, 10);
    topTokens.forEach((token, index) => {
      if (!matches.has(token)) {
        matches.set(token, Number((0.55 - index * 0.02).toFixed(4)));
      }
    });

    const keywords = Array.from(matches.entries())
      .map(([label, score]) => ({ label, score: this.clampScore(score) }))
      .sort((left, right) => right.score - left.score)
      .slice(0, 20);

    const caption = this.buildFallbackCaption(input, keywords);
    return {
      keywords,
      caption,
      source: 'fallback'
    };
  }

  private buildFallbackCaption(input: AnalyzeInput, keywords: PhotoAiKeywordScore[]): string {
    const description = (input.description || '').trim();
    if (description) {
      return description.length > 180 ? `${description.slice(0, 177)}...` : description;
    }
    const baseName = this.humanizeFilename(input.filename || basename(input.filePath));
    const keywordText = keywords.slice(0, 3).map((keyword) => keyword.label).join(', ');
    if (keywordText) {
      return `Photo: ${baseName} (${keywordText})`;
    }
    return `Photo: ${baseName}`;
  }

  private humanizeFilename(filename: string): string {
    return filename
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/[_\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private normalizeKeywords(value: string[]): string[] {
    return Array.from(
      new Set(
        value
          .map((item) => this.normalizeText(item))
          .map((item) => item.trim())
          .filter((item) => item.length >= 2)
      )
    ).slice(0, 50);
  }

  private uniqueKeywords(items: PhotoAiKeywordScore[]): PhotoAiKeywordScore[] {
    const dedup = new Map<string, PhotoAiKeywordScore>();
    items.forEach((item) => {
      const key = this.normalizeText(item.label);
      if (!key) return;
      const existing = dedup.get(key);
      if (!existing || item.score > existing.score) {
        dedup.set(key, { label: item.label.trim(), score: this.clampScore(item.score) });
      }
    });
    return Array.from(dedup.values()).sort((left, right) => right.score - left.score);
  }

  private tokenize(value: string): string[] {
    return Array.from(
      new Set(
        this.normalizeText(value)
          .split(/[^a-z0-9]+/)
          .map((token) => token.trim())
          .filter((token) => token.length >= 2 && !STOP_WORDS.has(token))
      )
    );
  }

  private normalizeText(value: string): string {
    return (value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  private toStringArray(value: JsonValue): string[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
  }

  private safeText(value: JsonValue): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private safeNumber(value: JsonValue): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  }

  private clampScore(value: number): number {
    const clamped = Math.max(0, Math.min(1, value));
    return Number(clamped.toFixed(4));
  }
}

