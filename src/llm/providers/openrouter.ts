import { estimateTokens } from '../pricing';
import {
  RouterError,
  type LLMCompletionResult,
  type LLMProviderAdapter,
  type LLMRequest,
} from '../types';
import {
  normalizeTransportError,
  resolveApiKey,
  resolveNonEmpty,
  resolveTokenCount,
  responseToRouterError,
  type FetchImpl,
} from './http';

export const DEFAULT_OPENROUTER_URL =
  'https://openrouter.ai/api/v1/chat/completions';

export const DEFAULT_OPENROUTER_FREE_MODEL =
  'meta-llama/llama-3.3-70b-instruct:free';

export interface OpenRouterAdapterOptions {
  apiKey?: string;
  model?: string;
  url?: string;
  fetchImpl?: FetchImpl;
}

interface OpenAIChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
  usage?: {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
  };
}

/**
 * Creates an OpenRouter `:free` tier adapter (`openrouter_free`) using standard `fetch`
 * against the OpenAI-compatible chat completions endpoint.
 */
export function createOpenRouterAdapter(
  options: OpenRouterAdapterOptions = {},
): LLMProviderAdapter {
  const id = 'openrouter_free' as const;
  const envVar = 'OPENROUTER_API_KEY';
  const endpoint = resolveNonEmpty(options.url) || DEFAULT_OPENROUTER_URL;
  const fetchImpl: FetchImpl = options.fetchImpl ?? globalThis.fetch;

  function getApiKey(): string {
    return resolveApiKey(options.apiKey, envVar);
  }

  return {
    id,

    isAvailable(): boolean {
      return Boolean(getApiKey());
    },

    defaultModel(): string {
      return (
        resolveNonEmpty(options.model) ||
        resolveNonEmpty(process.env.OPENROUTER_FREE_MODEL) ||
        DEFAULT_OPENROUTER_FREE_MODEL
      );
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

      const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
      if (req.systemPrompt) {
        messages.push({ role: 'system', content: req.systemPrompt });
      }
      messages.push({ role: 'user', content: req.userPrompt });

      const body: Record<string, unknown> = {
        model,
        messages,
      };
      if (req.maxTokens !== undefined) {
        body.max_tokens = req.maxTokens;
      }
      if (req.temperature !== undefined) {
        body.temperature = req.temperature;
      }
      if (req.schema) {
        body.response_format = { type: 'json_object' };
      }

      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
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

      let payload: OpenAIChatCompletionResponse;
      try {
        payload = (await response.json()) as OpenAIChatCompletionResponse;
      } catch (err) {
        throw normalizeTransportError(id, err, apiKey);
      }

      const rawContent = payload.choices?.[0]?.message?.content;
      const text = typeof rawContent === 'string' ? rawContent : '';

      const fallbackInput = estimateTokens(
        req.systemPrompt ? `${req.systemPrompt}\n${req.userPrompt}` : req.userPrompt,
      );
      const fallbackOutput = estimateTokens(text);

      return {
        text,
        inputTokens: resolveTokenCount(
          payload.usage?.prompt_tokens,
          fallbackInput,
        ),
        outputTokens: resolveTokenCount(
          payload.usage?.completion_tokens,
          fallbackOutput,
        ),
      };
    },
  };
}
