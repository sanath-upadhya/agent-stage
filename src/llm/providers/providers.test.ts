import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  createDefaultAdapters,
  createDefaultLLMRouter,
  createGeminiAdapter,
  createGroqAdapter,
  createOpenRouterAdapter,
  DEFAULT_GEMINI_BASE_URL,
  DEFAULT_GEMINI_FREE_MODEL,
  DEFAULT_GEMINI_PAID_MODELS,
  DEFAULT_GROQ_FREE_MODEL,
  DEFAULT_GROQ_URL,
  DEFAULT_OPENROUTER_FREE_MODEL,
  DEFAULT_OPENROUTER_URL,
  estimateTokens,
  RouterError,
  type LLMRequest,
} from '../index';

const BASE_REQ: LLMRequest<unknown> = {
  seasonId: 'season-test',
  round: 1,
  slot: 2,
  tier: 'scramble',
  systemPrompt: 'You are a simulation engine.',
  userPrompt: 'Resolve this round.',
  maxTokens: 256,
  temperature: 0.4,
};

const SCHEMA_REQ: LLMRequest<{ winner: string }> = {
  ...BASE_REQ,
  schema: z.object({ winner: z.string() }),
};

function jsonResponse(
  body: unknown,
  status: number = 200,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

function makeAbortError(message = 'The operation was aborted.'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

const TRACKED_ENV_VARS = [
  'GEMINI_API_KEY',
  'GEMINI_FREE_API_KEY',
  'GEMINI_MODEL_DECISION',
  'GEMINI_MODEL_SCRAMBLE',
  'GEMINI_MODEL_NARRATIVE',
  'GEMINI_FREE_MODEL',
  'OPENROUTER_API_KEY',
  'OPENROUTER_FREE_MODEL',
  'GROQ_API_KEY',
  'GROQ_FREE_MODEL',
] as const;

describe('LLM Provider Adapters', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of TRACKED_ENV_VARS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of TRACKED_ENV_VARS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
    vi.restoreAllMocks();
  });

  describe('createGeminiAdapter', () => {
    it('reports availability based on tier-specific API keys', () => {
      const paid = createGeminiAdapter({ id: 'gemini_paid' });
      const free = createGeminiAdapter({ id: 'gemini_free' });
      expect(paid.isAvailable('decision')).toBe(false);
      expect(free.isAvailable('decision')).toBe(false);

      process.env.GEMINI_API_KEY = 'paid-key';
      expect(paid.isAvailable('decision')).toBe(true);
      expect(free.isAvailable('decision')).toBe(false);

      process.env.GEMINI_FREE_API_KEY = 'free-key';
      expect(free.isAvailable('narrative')).toBe(true);
    });

    it('resolves default models and env overrides for paid and free tiers', () => {
      const paid = createGeminiAdapter({ id: 'gemini_paid' });
      expect(paid.defaultModel('decision')).toBe(
        DEFAULT_GEMINI_PAID_MODELS.decision,
      );
      expect(paid.defaultModel('scramble')).toBe(
        DEFAULT_GEMINI_PAID_MODELS.scramble,
      );
      expect(paid.defaultModel('narrative')).toBe(
        DEFAULT_GEMINI_PAID_MODELS.narrative,
      );

      process.env.GEMINI_MODEL_DECISION = 'custom-decision';
      process.env.GEMINI_MODEL_SCRAMBLE = 'custom-scramble';
      process.env.GEMINI_MODEL_NARRATIVE = 'custom-narrative';
      expect(paid.defaultModel('decision')).toBe('custom-decision');
      expect(paid.defaultModel('scramble')).toBe('custom-scramble');
      expect(paid.defaultModel('narrative')).toBe('custom-narrative');

      const free = createGeminiAdapter({ id: 'gemini_free' });
      expect(free.defaultModel('narrative')).toBe(DEFAULT_GEMINI_FREE_MODEL);
      process.env.GEMINI_FREE_MODEL = 'gemini-free-override';
      expect(free.defaultModel('scramble')).toBe('gemini-free-override');
    });

    it('sends correct URL, x-goog-api-key header (no key in URL), and JSON mode', async () => {
      const apiKey = 'secret-gemini-paid-key';
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          candidates: [
            {
              content: {
                parts: [{ text: '{"winner":' }, { text: '"alice"}' }],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 42,
            candidatesTokenCount: 11,
          },
        }),
      );

      const adapter = createGeminiAdapter({
        id: 'gemini_paid',
        apiKey,
        fetchImpl: fetchMock,
      });

      const result = await adapter.complete(
        SCHEMA_REQ as LLMRequest<unknown>,
        '3.5-flash-lite',
        new AbortController().signal,
      );

      expect(result).toEqual({
        text: '{"winner":"alice"}',
        inputTokens: 42,
        outputTokens: 11,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe(
        `${DEFAULT_GEMINI_BASE_URL}/models/3.5-flash-lite:generateContent`,
      );
      expect(String(url)).not.toContain(apiKey);
      expect(init?.method).toBe('POST');

      const headers = new Headers(init?.headers);
      expect(headers.get('x-goog-api-key')).toBe(apiKey);
      expect(headers.get('content-type')).toBe('application/json');

      const parsedBody = JSON.parse(String(init?.body)) as Record<
        string,
        unknown
      >;
      expect(parsedBody).toMatchObject({
        systemInstruction: { parts: [{ text: BASE_REQ.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: BASE_REQ.userPrompt }] }],
        generationConfig: {
          maxOutputTokens: 256,
          temperature: 0.4,
          responseMimeType: 'application/json',
        },
      });
    });

    it('falls back to estimateTokens when usageMetadata is missing', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          candidates: [
            { content: { parts: [{ text: 'Campfire crackles softly.' }] } },
          ],
        }),
      );

      const adapter = createGeminiAdapter({
        id: 'gemini_free',
        apiKey: 'free-test-key',
        fetchImpl: fetchMock,
      });

      const result = await adapter.complete(
        BASE_REQ,
        DEFAULT_GEMINI_FREE_MODEL,
        new AbortController().signal,
      );

      expect(result.text).toBe('Campfire crackles softly.');
      expect(result.inputTokens).toBe(
        estimateTokens(`${BASE_REQ.systemPrompt}\n${BASE_REQ.userPrompt}`),
      );
      expect(result.outputTokens).toBe(
        estimateTokens('Campfire crackles softly.'),
      );
    });

    it('normalizes 429+Retry-After, 401, 403, 500, and AbortError into RouterError and redacts keys', async () => {
      const secret = 'ultra-secret-gemini-key';

      const cases: Array<{
        setup: () => Promise<Response>;
        expectedKind: RouterError['kind'];
        expectedRetryAfterMs?: number;
        expectedStatus?: number;
      }> = [
        {
          setup: () =>
            Promise.resolve(
              jsonResponse({ error: `Rate limited for ${secret}` }, 429, {
                'Retry-After': '3',
              }),
            ),
          expectedKind: 'rate_limit',
          expectedRetryAfterMs: 3000,
          expectedStatus: 429,
        },
        {
          setup: () =>
            Promise.resolve(jsonResponse({ error: 'unauthorized' }, 401)),
          expectedKind: 'auth',
          expectedStatus: 401,
        },
        {
          setup: () =>
            Promise.resolve(jsonResponse({ error: 'forbidden' }, 403)),
          expectedKind: 'auth',
          expectedStatus: 403,
        },
        {
          setup: () =>
            Promise.resolve(jsonResponse({ error: 'boom' }, 500)),
          expectedKind: 'server_error',
          expectedStatus: 500,
        },
        {
          setup: () => Promise.reject(makeAbortError()),
          expectedKind: 'timeout',
        },
      ];

      for (const tc of cases) {
        const adapter = createGeminiAdapter({
          id: 'gemini_paid',
          apiKey: secret,
          fetchImpl: vi.fn<typeof fetch>().mockImplementation(tc.setup),
        });

        try {
          await adapter.complete(
            BASE_REQ,
            'helium',
            new AbortController().signal,
          );
          expect.unreachable(`Expected RouterError (${tc.expectedKind})`);
        } catch (err) {
          expect(err).toBeInstanceOf(RouterError);
          const routerErr = err as RouterError;
          expect(routerErr.kind).toBe(tc.expectedKind);
          expect(routerErr.message).not.toContain(secret);
          if (tc.expectedRetryAfterMs !== undefined) {
            expect(routerErr.retryAfterMs).toBe(tc.expectedRetryAfterMs);
          }
          if (tc.expectedStatus !== undefined) {
            expect(routerErr.statusCode).toBe(tc.expectedStatus);
          }
        }
      }
    });
  });

  describe('createOpenRouterAdapter', () => {
    it('returns unavailable without key and supports OPENROUTER_FREE_MODEL override', () => {
      const adapter = createOpenRouterAdapter();
      expect(adapter.id).toBe('openrouter_free');
      expect(adapter.isAvailable('decision')).toBe(false);
      expect(adapter.defaultModel('decision')).toBe(
        DEFAULT_OPENROUTER_FREE_MODEL,
      );

      process.env.OPENROUTER_API_KEY = 'or-key';
      process.env.OPENROUTER_FREE_MODEL = 'qwen/qwen-2.5:free';
      expect(adapter.isAvailable('decision')).toBe(true);
      expect(adapter.defaultModel('decision')).toBe('qwen/qwen-2.5:free');
    });

    it('sends OpenAI-compatible request with json_object response_format and parses usage', async () => {
      const apiKey = 'or-secret-key';
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          choices: [{ message: { content: '{"winner":"bob"}' } }],
          usage: { prompt_tokens: 30, completion_tokens: 9 },
        }),
      );

      const adapter = createOpenRouterAdapter({
        apiKey,
        fetchImpl: fetchMock,
      });

      const result = await adapter.complete(
        SCHEMA_REQ as LLMRequest<unknown>,
        DEFAULT_OPENROUTER_FREE_MODEL,
        new AbortController().signal,
      );

      expect(result).toEqual({
        text: '{"winner":"bob"}',
        inputTokens: 30,
        outputTokens: 9,
      });

      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe(DEFAULT_OPENROUTER_URL);
      expect(String(url)).not.toContain(apiKey);
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe(`Bearer ${apiKey}`);

      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body).toMatchObject({
        model: DEFAULT_OPENROUTER_FREE_MODEL,
        messages: [
          { role: 'system', content: BASE_REQ.systemPrompt },
          { role: 'user', content: BASE_REQ.userPrompt },
        ],
        max_tokens: 256,
        temperature: 0.4,
        response_format: { type: 'json_object' },
      });
    });

    it('falls back to estimateTokens and maps errors properly', async () => {
      const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          choices: [{ message: { content: 'No usage field here.' } }],
        }),
      );
      const adapter = createOpenRouterAdapter({
        apiKey: 'or-key',
        fetchImpl: okFetch,
      });
      const res = await adapter.complete(
        BASE_REQ,
        DEFAULT_OPENROUTER_FREE_MODEL,
        new AbortController().signal,
      );
      expect(res.inputTokens).toBe(
        estimateTokens(`${BASE_REQ.systemPrompt}\n${BASE_REQ.userPrompt}`),
      );
      expect(res.outputTokens).toBe(estimateTokens('No usage field here.'));

      const rateLimitAdapter = createOpenRouterAdapter({
        apiKey: 'or-key',
        fetchImpl: vi
          .fn<typeof fetch>()
          .mockResolvedValue(
            jsonResponse({ error: 'too many requests' }, 429, {
              'Retry-After': '1.5',
            }),
          ),
      });
      await expect(
        rateLimitAdapter.complete(
          BASE_REQ,
          DEFAULT_OPENROUTER_FREE_MODEL,
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({
        kind: 'rate_limit',
        retryAfterMs: 1500,
        statusCode: 429,
      });
    });
  });

  describe('createGroqAdapter', () => {
    it('returns unavailable without key and supports GROQ_FREE_MODEL override', () => {
      const adapter = createGroqAdapter();
      expect(adapter.id).toBe('groq_free');
      expect(adapter.isAvailable('scramble')).toBe(false);
      expect(adapter.defaultModel('scramble')).toBe(DEFAULT_GROQ_FREE_MODEL);

      process.env.GROQ_API_KEY = 'groq-key';
      process.env.GROQ_FREE_MODEL = 'llama-3.3-70b-versatile';
      expect(adapter.isAvailable('scramble')).toBe(true);
      expect(adapter.defaultModel('scramble')).toBe('llama-3.3-70b-versatile');
    });

    it('sends OpenAI-compatible request to Groq endpoint and parses response', async () => {
      const apiKey = 'groq-secret-key';
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          choices: [{ message: { content: '{"winner":"cara"}' } }],
          usage: { prompt_tokens: 20, completion_tokens: 7 },
        }),
      );

      const adapter = createGroqAdapter({ apiKey, fetchImpl: fetchMock });
      const result = await adapter.complete(
        SCHEMA_REQ as LLMRequest<unknown>,
        DEFAULT_GROQ_FREE_MODEL,
        new AbortController().signal,
      );

      expect(result).toEqual({
        text: '{"winner":"cara"}',
        inputTokens: 20,
        outputTokens: 7,
      });

      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe(DEFAULT_GROQ_URL);
      expect(String(url)).not.toContain(apiKey);
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe(`Bearer ${apiKey}`);

      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.response_format).toEqual({ type: 'json_object' });
    });

    it('maps 401, 500, and AbortError to RouterError and falls back to estimateTokens', async () => {
      const noUsageAdapter = createGroqAdapter({
        apiKey: 'groq-key',
        fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(
          jsonResponse({
            choices: [{ message: { content: 'Groq fallback tokens.' } }],
          }),
        ),
      });
      const ok = await noUsageAdapter.complete(
        BASE_REQ,
        DEFAULT_GROQ_FREE_MODEL,
        new AbortController().signal,
      );
      expect(ok.outputTokens).toBe(estimateTokens('Groq fallback tokens.'));

      const authAdapter = createGroqAdapter({
        apiKey: 'groq-key',
        fetchImpl: vi
          .fn<typeof fetch>()
          .mockResolvedValue(jsonResponse({ error: 'bad key' }, 401)),
      });
      await expect(
        authAdapter.complete(
          BASE_REQ,
          DEFAULT_GROQ_FREE_MODEL,
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ kind: 'auth', statusCode: 401 });

      const timeoutAdapter = createGroqAdapter({
        apiKey: 'groq-key',
        fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(makeAbortError()),
      });
      await expect(
        timeoutAdapter.complete(
          BASE_REQ,
          DEFAULT_GROQ_FREE_MODEL,
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ kind: 'timeout' });
    });
  });

  describe('createDefaultAdapters & createDefaultLLMRouter cascade', () => {
    it('returns adapters in the exact cascade order', () => {
      const adapters = createDefaultAdapters();
      expect(adapters.map((a) => a.id)).toEqual([
        'gemini_paid',
        'gemini_free',
        'openrouter_free',
        'groq_free',
        'mock',
      ]);
    });

    it('cascades gemini_paid (429) -> gemini_free (500) -> openrouter_free (429) -> groq_free (ok)', async () => {
      process.env.GEMINI_API_KEY = 'paid-key';
      process.env.GEMINI_FREE_API_KEY = 'free-key';
      process.env.OPENROUTER_API_KEY = 'or-key';
      process.env.GROQ_API_KEY = 'groq-key';

      const calledUrls: string[] = [];
      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
        const urlStr = String(url);
        calledUrls.push(urlStr);
        const headers = new Headers(init?.headers);

        if (urlStr.startsWith(DEFAULT_GEMINI_BASE_URL)) {
          if (headers.get('x-goog-api-key') === 'paid-key') {
            return jsonResponse({ error: 'quota exceeded' }, 429);
          }
          return jsonResponse({ error: 'internal error' }, 500);
        }

        if (urlStr === DEFAULT_OPENROUTER_URL) {
          return jsonResponse({ error: 'rate limit' }, 429);
        }

        if (urlStr === DEFAULT_GROQ_URL) {
          return jsonResponse({
            choices: [{ message: { content: '{"winner":"groq-wins"}' } }],
            usage: { prompt_tokens: 18, completion_tokens: 8 },
          });
        }

        throw new Error(`Unexpected URL: ${urlStr}`);
      });

      const router = createDefaultLLMRouter({
        maxRetries: 0,
        adapterOptions: { fetchImpl: fetchMock },
      });

      const response = await router.complete(SCHEMA_REQ);
      expect(response.provider).toBe('groq_free');
      expect(response.data).toEqual({ winner: 'groq-wins' });
      expect(response.usage.fallbackUsed).toBe(true);
      expect(response.attempts.map((a) => [a.provider, a.status])).toEqual([
        ['gemini_paid', 'error'],
        ['gemini_free', 'error'],
        ['openrouter_free', 'error'],
        ['groq_free', 'ok'],
      ]);
      expect(calledUrls).toHaveLength(4);
    });

    it('falls back to mock when all external providers fail', async () => {
      process.env.GEMINI_API_KEY = 'paid-key';
      process.env.GEMINI_FREE_API_KEY = 'free-key';
      process.env.OPENROUTER_API_KEY = 'or-key';
      process.env.GROQ_API_KEY = 'groq-key';

      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(jsonResponse({ error: 'down' }, 503));

      const router = createDefaultLLMRouter({
        maxRetries: 0,
        adapterOptions: { fetchImpl: fetchMock },
      });

      const response = await router.complete(SCHEMA_REQ);
      expect(response.provider).toBe('mock');
      expect(response.usage.fallbackUsed).toBe(true);
      expect(response.data).toBeDefined();
      expect(typeof response.data?.winner).toBe('string');
      expect(response.attempts.map((a) => [a.provider, a.status])).toEqual([
        ['gemini_paid', 'error'],
        ['gemini_free', 'error'],
        ['openrouter_free', 'error'],
        ['groq_free', 'error'],
        ['mock', 'ok'],
      ]);
    });
  });
});
