import { estimateTokens } from '../pricing';
import {
  RouterError,
  type LLMCompletionResult,
  type LLMProviderAdapter,
  type LLMRequest,
  type TaskTier,
} from '../types';
import {
  normalizeTransportError,
  resolveApiKey,
  resolveNonEmpty,
  resolveTokenCount,
  responseToRouterError,
  type FetchImpl,
} from './http';

export type GeminiProviderId = 'gemini_paid' | 'gemini_free';

export const DEFAULT_GEMINI_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta';

export const DEFAULT_GEMINI_PAID_MODELS: Readonly<Record<TaskTier, string>> =
  Object.freeze({
    decision: 'decision-2',
    scramble: '3.5-flash-lite',
    narrative: 'helium',
  });

export const DEFAULT_GEMINI_FREE_MODEL = 'gemini-2.0-flash-lite';

export interface GeminiAdapterOptions {
  id?: GeminiProviderId;
  apiKey?: string;
  models?: Partial<Record<TaskTier, string>>;
  baseUrl?: string;
  fetchImpl?: FetchImpl;
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: unknown }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: unknown;
    candidatesTokenCount?: unknown;
  };
}

function resolvePaidModel(
  tier: TaskTier,
  overrides?: Partial<Record<TaskTier, string>>,
): string {
  const explicit = resolveNonEmpty(overrides?.[tier]);
  if (explicit) {
    return explicit;
  }

  switch (tier) {
    case 'decision':
      return (
        resolveNonEmpty(process.env.GEMINI_MODEL_DECISION) ||
        DEFAULT_GEMINI_PAID_MODELS.decision
      );
    case 'scramble':
      return (
        resolveNonEmpty(process.env.GEMINI_MODEL_SCRAMBLE) ||
        DEFAULT_GEMINI_PAID_MODELS.scramble
      );
    case 'narrative':
      return (
        resolveNonEmpty(process.env.GEMINI_MODEL_NARRATIVE) ||
        DEFAULT_GEMINI_PAID_MODELS.narrative
      );
  }
}

function resolveFreeModel(
  tier: TaskTier,
  overrides?: Partial<Record<TaskTier, string>>,
): string {
  const explicit = resolveNonEmpty(overrides?.[tier]);
  if (explicit) {
    return explicit;
  }
  return (
    resolveNonEmpty(process.env.GEMINI_FREE_MODEL) || DEFAULT_GEMINI_FREE_MODEL
  );
}

function extractGeminiText(payload: GeminiGenerateContentResponse): string {
  const parts = payload.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) {
    return '';
  }
  let text = '';
  for (const part of parts) {
    if (part && typeof part.text === 'string') {
      text += part.text;
    }
  }
  return text;
}

/**
 * Creates a Gemini REST API adapter supporting both `gemini_paid` and `gemini_free`
 * using standard `fetch` and `x-goog-api-key` header authentication.
 */
export function createGeminiAdapter(
  options: GeminiAdapterOptions = {},
): LLMProviderAdapter {
  const id: GeminiProviderId = options.id ?? 'gemini_paid';
  const envVar = id === 'gemini_free' ? 'GEMINI_FREE_API_KEY' : 'GEMINI_API_KEY';
  const baseUrl = (
    resolveNonEmpty(options.baseUrl) || DEFAULT_GEMINI_BASE_URL
  ).replace(/\/+$/, '');
  const fetchImpl: FetchImpl = options.fetchImpl ?? globalThis.fetch;

  function getApiKey(): string {
    return resolveApiKey(options.apiKey, envVar);
  }

  return {
    id,

    isAvailable(): boolean {
      return Boolean(getApiKey());
    },

    defaultModel(tier: TaskTier): string {
      return id === 'gemini_free'
        ? resolveFreeModel(tier, options.models)
        : resolvePaidModel(tier, options.models);
    },

    async complete(
      req: LLMRequest<unknown>,
      model: string,
      signal: AbortSignal,
    ): Promise<LLMCompletionResult> {
      const apiKey = getApiKey();
      if (!apiKey) {
        throw new RouterError(
          `Missing API key for provider ${id} (${envVar})`,
          'auth',
        );
      }

      const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;

      const generationConfig: Record<string, unknown> = {};
      if (req.maxTokens !== undefined) {
        generationConfig.maxOutputTokens = req.maxTokens;
      }
      if (req.temperature !== undefined) {
        generationConfig.temperature = req.temperature;
      }
      if (req.schema) {
        generationConfig.responseMimeType = 'application/json';
      }

      const body: Record<string, unknown> = {
        contents: [
          {
            role: 'user',
            parts: [{ text: req.userPrompt }],
          },
        ],
      };

      if (req.systemPrompt) {
        body.systemInstruction = {
          parts: [{ text: req.systemPrompt }],
        };
      }

      if (Object.keys(generationConfig).length > 0) {
        body.generationConfig = generationConfig;
      }

      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal,
        });
      } catch (err) {
        throw normalizeTransportError(id, err, apiKey);
      }

      if (!response.ok) {
        throw await responseToRouterError(id, response, apiKey);
      }

      let payload: GeminiGenerateContentResponse;
      try {
        payload = (await response.json()) as GeminiGenerateContentResponse;
      } catch (err) {
        throw normalizeTransportError(id, err, apiKey);
      }

      const text = extractGeminiText(payload);
      const fallbackInput = estimateTokens(
        req.systemPrompt ? `${req.systemPrompt}\n${req.userPrompt}` : req.userPrompt,
      );
      const fallbackOutput = estimateTokens(text);

      const inputTokens = resolveTokenCount(
        payload.usageMetadata?.promptTokenCount,
        fallbackInput,
      );
      const outputTokens = resolveTokenCount(
        payload.usageMetadata?.candidatesTokenCount,
        fallbackOutput,
      );

      return {
        text,
        inputTokens,
        outputTokens,
      };
    },
  };
}
