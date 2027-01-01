import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  clearMockResponders,
  createMockBrain,
  registerMockResponder,
} from './mock-brain';
import { estimateCostUsd, estimateTokens, MODEL_PRICING_PER_1M } from './pricing';
import { createLLMRouter, extractJsonText } from './router';
import {
  RouterError,
  type LLMCompletionResult,
  type LLMProviderAdapter,
  type LLMRequest,
  type LLMUsageRecord,
  type ProviderId,
  type TaskTier,
} from './types';

function makeRequest<T = unknown>(
  overrides: Partial<LLMRequest<T>> = {},
): LLMRequest<T> {
  return {
    seasonId: 'season-1',
    round: 1,
    slot: 1,
    tier: 'narrative',
    systemPrompt: 'You are the island narrator.',
    userPrompt: 'Describe the evening camp conversation.',
    seed: 42,
    ...overrides,
  };
}

function createFakeAdapter(config: {
  id: ProviderId;
  model?: string | ((tier: TaskTier) => string);
  available?: boolean | ((tier: TaskTier) => boolean);
  complete: (
    req: LLMRequest<unknown>,
    model: string,
    signal: AbortSignal,
  ) => Promise<LLMCompletionResult>;
}): LLMProviderAdapter {
  const { id, model, available = true, complete } = config;
  return {
    id,
    isAvailable(tier: TaskTier): boolean {
      return typeof available === 'function' ? available(tier) : available;
    },
    defaultModel(tier: TaskTier): string {
      if (typeof model === 'function') {
        return model(tier);
      }
      if (typeof model === 'string') {
        return model;
      }
      if (id === 'gemini_paid') {
        if (tier === 'narrative') return 'helium';
        if (tier === 'scramble') return '3.5-flash-lite';
        return 'decision-2';
      }
      return `${id}-${tier}`;
    },
    complete,
  };
}

describe('pricing', () => {
  it('estimates USD costs for paid Gemini models, free tiers, and mock', () => {
    expect(MODEL_PRICING_PER_1M['helium']).toBeDefined();
    expect(MODEL_PRICING_PER_1M['3.5-flash-lite']).toBeDefined();
    expect(MODEL_PRICING_PER_1M['decision-2']).toBeDefined();

    // helium: $1.25 / 1M input, $5.00 / 1M output
    expect(estimateCostUsd('gemini_paid', 'helium', 100_000, 20_000)).toBe(0.225);
    // 3.5-flash-lite: $0.10 / 1M input, $0.40 / 1M output
    expect(
      estimateCostUsd('gemini_paid', '3.5-flash-lite', 500_000, 250_000),
    ).toBe(0.15);
    // decision-2: $0.075 / 1M input, $0.30 / 1M output
    expect(
      estimateCostUsd('gemini_paid', 'decision-2', 1_000_000, 1_000_000),
    ).toBe(0.375);
    // Prefixed model names still resolve accurately
    expect(
      estimateCostUsd('gemini_paid', 'models/decision-2', 1_000_000, 0),
    ).toBe(0.075);

    // Free and mock providers always cost 0
    expect(estimateCostUsd('gemini_free', 'helium', 1_000_000, 1_000_000)).toBe(0);
    expect(
      estimateCostUsd('openrouter_free', 'meta/llama:free', 500_000, 500_000),
    ).toBe(0);
    expect(estimateCostUsd('groq_free', 'llama-3', 500_000, 500_000)).toBe(0);
    expect(estimateCostUsd('mock', 'mock-narrative', 500_000, 500_000)).toBe(0);

    // Negative / NaN token counts never yield negative cost
    expect(estimateCostUsd('gemini_paid', 'helium', -100, Number.NaN)).toBe(0);
  });

  it('provides a lightweight fallback token estimator', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });
});

describe('MockBrain determinism and responders', () => {
  afterEach(() => {
    clearMockResponders();
  });

  it('returns identical outputs for identical seeds and differing outputs for different seeds', async () => {
    const router = createLLMRouter();

    const first = await router.complete(makeRequest({ seed: 101 }));
    const repeat = await router.complete(makeRequest({ seed: 101 }));
    const differentSeed = await router.complete(makeRequest({ seed: 202 }));

    expect(first.provider).toBe('mock');
    expect(first.text.length).toBeGreaterThan(10);
    expect(repeat.text).toBe(first.text);
    expect(differentSeed.text).not.toBe(first.text);
    expect(first.usage.costUsd).toBe(0);
    expect(first.usage.fallbackUsed).toBe(false);
  });

  it('supports deterministic structured JSON via custom mockHandler and registerMockResponder', async () => {
    const VoteSchema = z.object({
      targetId: z.string(),
      reason: z.string(),
    });

    const mockBrain = createMockBrain({
      mockHandler: ({ prng, req }) => {
        if (req.tier === 'decision') {
          return {
            targetId: prng.pick(['maya', 'devon', 'kai', 'lena']),
            reason: `seed-picked-${prng.int(1, 999)}`,
          };
        }
        return undefined;
      },
    });

    const router = createLLMRouter({ mockBrain });

    const r1 = await router.complete(
      makeRequest({ tier: 'decision', seed: 77, schema: VoteSchema }),
    );
    const r2 = await router.complete(
      makeRequest({ tier: 'decision', seed: 77, schema: VoteSchema }),
    );
    const r3 = await router.complete(
      makeRequest({ tier: 'decision', seed: 88, schema: VoteSchema }),
    );

    expect(r1.data).toEqual(r2.data);
    expect(r1.data).not.toEqual(r3.data);
    expect(['maya', 'devon', 'kai', 'lena']).toContain(r1.data?.targetId);

    // Module-level responder works for default MockBrain instances and unsubscribes cleanly
    const unsubscribe = registerMockResponder(({ req }) => {
      if (req.tier === 'scramble') {
        return { targetId: 'override', reason: 'global-responder' };
      }
      return undefined;
    });

    const defaultRouter = createLLMRouter();
    const overridden = await defaultRouter.complete(
      makeRequest({ tier: 'scramble', schema: VoteSchema }),
    );
    expect(overridden.data).toEqual({
      targetId: 'override',
      reason: 'global-responder',
    });

    unsubscribe();
    const afterUnsub = await defaultRouter.complete(
      makeRequest({ tier: 'scramble', schema: VoteSchema }),
    );
    expect(afterUnsub.data?.targetId).not.toBe('override');
    expect(typeof afterUnsub.data?.targetId).toBe('string');
  });
});

describe('createLLMRouter cascade and fallback', () => {
  it('cascades from provider 1 to provider 2 on 429 rate-limit and marks fallbackUsed', async () => {
    const paidComplete = vi.fn().mockRejectedValue(
      new RouterError('Too many requests', 'rate_limit', {
        statusCode: 429,
        retryAfterMs: 5_000,
      }),
    );
    const freeComplete = vi.fn().mockResolvedValue({
      text: 'The torchlight flickers across camp.',
      inputTokens: 120,
      outputTokens: 30,
    });

    // Pass adapters out of order to verify priority ordering (`gemini_paid` before `gemini_free`)
    const router = createLLMRouter({
      adapters: [
        createFakeAdapter({ id: 'gemini_free', complete: freeComplete }),
        createFakeAdapter({ id: 'gemini_paid', complete: paidComplete }),
      ],
      maxRetries: 0,
    });

    const res = await router.complete(makeRequest());

    expect(paidComplete).toHaveBeenCalledTimes(1);
    expect(freeComplete).toHaveBeenCalledTimes(1);
    expect(res.provider).toBe('gemini_free');
    expect(res.text).toBe('The torchlight flickers across camp.');
    expect(res.usage.fallbackUsed).toBe(true);
    expect(res.usage.costUsd).toBe(0);
    expect(res.attempts).toEqual([
      {
        provider: 'gemini_paid',
        model: 'helium',
        status: 'error',
        error: 'Too many requests',
      },
      {
        provider: 'gemini_free',
        model: 'gemini_free-narrative',
        status: 'ok',
      },
    ]);
  });

  it('cascades on 5xx and AbortController timeout all the way down to MockBrain without crashing', async () => {
    const paidComplete = vi
      .fn()
      .mockRejectedValue(
        new RouterError('Internal server error', 'server_error', {
          statusCode: 503,
        }),
      );
    const freeComplete = vi.fn().mockImplementation(
      (_req: LLMRequest<unknown>, _model: string, signal: AbortSignal) =>
        new Promise<LLMCompletionResult>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
        }),
    );

    const router = createLLMRouter({
      adapters: [
        createFakeAdapter({ id: 'gemini_paid', complete: paidComplete }),
        createFakeAdapter({ id: 'gemini_free', complete: freeComplete }),
      ],
      timeoutMs: 25,
      maxRetries: 0,
    });

    const res = await router.complete(makeRequest({ seed: 9 }));

    expect(res.provider).toBe('mock');
    expect(res.usage.fallbackUsed).toBe(true);
    expect(res.attempts.map((a) => [a.provider, a.status])).toEqual([
      ['gemini_paid', 'error'],
      ['gemini_free', 'error'],
      ['mock', 'ok'],
    ]);
  });

  it('retries transient failures up to maxRetries on the same provider before cascading', async () => {
    let calls = 0;
    const paidComplete = vi.fn().mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        throw new RouterError('Temporary 502', 'server_error', {
          statusCode: 502,
        });
      }
      return {
        text: 'Recovered on retry.',
        inputTokens: 100,
        outputTokens: 20,
      };
    });

    const sleepSpy = vi.fn().mockResolvedValue(undefined);
    const router = createLLMRouter({
      adapters: [createFakeAdapter({ id: 'gemini_paid', complete: paidComplete })],
      maxRetries: 1,
      retryBaseDelayMs: 50,
      sleep: sleepSpy,
    });

    const res = await router.complete(makeRequest());

    expect(paidComplete).toHaveBeenCalledTimes(2);
    expect(sleepSpy).toHaveBeenCalledWith(50);
    expect(res.provider).toBe('gemini_paid');
    expect(res.text).toBe('Recovered on retry.');
    expect(res.usage.fallbackUsed).toBe(false);
  });
});

describe('createLLMRouter circuit breaker', () => {
  it('opens after threshold failures, skips while open, and recovers via half-open after cooldown', async () => {
    let currentTime = 1_000;
    let shouldFail = true;

    const paidComplete = vi.fn().mockImplementation(async () => {
      if (shouldFail) {
        throw new RouterError('503 upstream down', 'server_error', {
          statusCode: 503,
        });
      }
      return {
        text: 'Paid provider recovered!',
        inputTokens: 80,
        outputTokens: 20,
      };
    });

    const freeComplete = vi.fn().mockResolvedValue({
      text: 'Free fallback reply.',
      inputTokens: 80,
      outputTokens: 20,
    });

    const router = createLLMRouter({
      adapters: [
        createFakeAdapter({ id: 'gemini_paid', complete: paidComplete }),
        createFakeAdapter({ id: 'gemini_free', complete: freeComplete }),
      ],
      maxRetries: 0,
      circuitBreakerThreshold: 3,
      circuitBreakerCooldownMs: 60_000,
      now: () => currentTime,
    });

    // 3 consecutive failures open the circuit
    for (let i = 0; i < 3; i += 1) {
      const r = await router.complete(makeRequest({ round: i + 1 }));
      expect(r.provider).toBe('gemini_free');
      expect(r.usage.fallbackUsed).toBe(true);
      currentTime += 100;
    }

    expect(paidComplete).toHaveBeenCalledTimes(3);
    const openStatus = router
      .getCircuitStatus()
      .find((s) => s.provider === 'gemini_paid');
    expect(openStatus?.state).toBe('open');
    expect(openStatus?.consecutiveFailures).toBe(3);

    // 4th call during cooldown skips paid provider entirely
    const whileOpen = await router.complete(makeRequest({ round: 4 }));
    expect(paidComplete).toHaveBeenCalledTimes(3);
    expect(whileOpen.provider).toBe('gemini_free');
    expect(whileOpen.attempts[0]).toMatchObject({
      provider: 'gemini_paid',
      status: 'skipped_circuit',
    });

    // Advance clock past cooldown -> half_open
    currentTime += 60_000;
    const halfOpenStatus = router
      .getCircuitStatus()
      .find((s) => s.provider === 'gemini_paid');
    expect(halfOpenStatus?.state).toBe('half_open');

    // Failed half-open probe immediately re-opens circuit
    const failedProbe = await router.complete(makeRequest({ round: 5 }));
    expect(paidComplete).toHaveBeenCalledTimes(4);
    expect(failedProbe.provider).toBe('gemini_free');
    expect(
      router.getCircuitStatus().find((s) => s.provider === 'gemini_paid')?.state,
    ).toBe('open');

    // Advance past second cooldown and allow paid provider to succeed -> closes circuit
    currentTime += 60_000;
    shouldFail = false;

    const recovered = await router.complete(makeRequest({ round: 6 }));
    expect(paidComplete).toHaveBeenCalledTimes(5);
    expect(recovered.provider).toBe('gemini_paid');
    expect(recovered.text).toBe('Paid provider recovered!');
    expect(recovered.usage.fallbackUsed).toBe(false);

    const closedStatus = router
      .getCircuitStatus()
      .find((s) => s.provider === 'gemini_paid');
    expect(closedStatus?.state).toBe('closed');
    expect(closedStatus?.consecutiveFailures).toBe(0);
    expect(closedStatus?.cooldownUntil).toBeNull();
  });
});

describe('createLLMRouter budget guard', () => {
  it('routes straight to MockBrain with fallbackUsed=true when season budget is exhausted', async () => {
    const paidComplete = vi.fn().mockResolvedValue({
      text: 'Should never be called',
      inputTokens: 50,
      outputTokens: 10,
    });

    const router = createLLMRouter({
      adapters: [createFakeAdapter({ id: 'gemini_paid', complete: paidComplete })],
      seasonBudgetUsd: 0.4,
      globalBudgetUsd: 9.0,
      getSpendSnapshot: () => ({
        seasonSpentUsd: 0.4,
        globalSpentUsd: 1.2,
      }),
    });

    const res = await router.complete(makeRequest());

    expect(paidComplete).not.toHaveBeenCalled();
    expect(res.provider).toBe('mock');
    expect(res.usage.fallbackUsed).toBe(true);
    expect(res.usage.costUsd).toBe(0);
    expect(res.attempts[0]).toMatchObject({
      provider: 'gemini_paid',
      status: 'skipped_budget',
    });
  });

  it('routes straight to MockBrain with fallbackUsed=true when global budget is exhausted', async () => {
    const paidComplete = vi.fn();
    const freeComplete = vi.fn();

    const router = createLLMRouter({
      adapters: [
        createFakeAdapter({ id: 'gemini_paid', complete: paidComplete }),
        createFakeAdapter({ id: 'gemini_free', complete: freeComplete }),
      ],
      seasonBudgetUsd: 0.4,
      globalBudgetUsd: 9.0,
    });

    const res = await router.complete(
      makeRequest({ seasonSpentUsd: 0.05, globalSpentUsd: 9.01 }),
    );

    expect(paidComplete).not.toHaveBeenCalled();
    expect(freeComplete).not.toHaveBeenCalled();
    expect(res.provider).toBe('mock');
    expect(res.usage.fallbackUsed).toBe(true);
    expect(
      res.attempts.filter((a) => a.status === 'skipped_budget'),
    ).toHaveLength(2);
  });

  it('honors forceMock without marking fallbackUsed', async () => {
    const paidComplete = vi.fn();
    const router = createLLMRouter({
      adapters: [createFakeAdapter({ id: 'gemini_paid', complete: paidComplete })],
    });

    const res = await router.complete(makeRequest({ forceMock: true }));

    expect(paidComplete).not.toHaveBeenCalled();
    expect(res.provider).toBe('mock');
    expect(res.usage.fallbackUsed).toBe(false);
    expect(res.attempts).toEqual([
      { provider: 'mock', model: 'mock-narrative', status: 'ok' },
    ]);
  });
});

describe('createLLMRouter JSON extraction and 1-shot Zod repair', () => {
  const ActionSchema = z.object({
    action: z.enum(['whisper', 'vote', 'play_card']),
    targetId: z.string().min(1),
  });

  it('unwraps ```json fences cleanly on the first attempt', async () => {
    expect(extractJsonText('```json\n{"a": 1}\n```')).toBe('{"a": 1}');
    expect(extractJsonText('Sure! Here you go:\n{"a": 2}\nThanks')).toBe(
      '{"a": 2}',
    );

    const paidComplete = vi.fn().mockResolvedValue({
      text: '```json\n{"action":"vote","targetId":"agent-3"}\n```',
      inputTokens: 200,
      outputTokens: 40,
    });

    const router = createLLMRouter({
      adapters: [createFakeAdapter({ id: 'gemini_paid', complete: paidComplete })],
    });

    const res = await router.complete(
      makeRequest({ tier: 'decision', schema: ActionSchema }),
    );

    expect(paidComplete).toHaveBeenCalledTimes(1);
    expect(res.provider).toBe('gemini_paid');
    expect(res.data).toEqual({ action: 'vote', targetId: 'agent-3' });
    expect(res.usage.fallbackUsed).toBe(false);
  });

  it('performs 1-shot Zod repair on the same provider and accumulates token usage', async () => {
    const promptsReceived: string[] = [];
    const paidComplete = vi.fn().mockImplementation(async (req: LLMRequest<unknown>) => {
      promptsReceived.push(req.userPrompt);
      if (promptsReceived.length === 1) {
        // Invalid enum value
        return {
          text: '{"action":"invalid_move","targetId":""}',
          inputTokens: 300,
          outputTokens: 50,
        };
      }
      return {
        text: '```json\n{"action":"whisper","targetId":"agent-2"}\n```',
        inputTokens: 400,
        outputTokens: 60,
      };
    });

    const router = createLLMRouter({
      adapters: [createFakeAdapter({ id: 'gemini_paid', complete: paidComplete })],
    });

    const res = await router.complete(
      makeRequest({ tier: 'decision', schema: ActionSchema }),
    );

    expect(paidComplete).toHaveBeenCalledTimes(2);
    expect(promptsReceived[1]).toContain('Schema validation failed');
    expect(promptsReceived[1]).toContain('action');
    expect(res.provider).toBe('gemini_paid');
    expect(res.data).toEqual({ action: 'whisper', targetId: 'agent-2' });
    expect(res.usage.inputTokens).toBe(700);
    expect(res.usage.outputTokens).toBe(110);
    expect(res.usage.fallbackUsed).toBe(false);
    expect(res.attempts.map((a) => a.status)).toEqual(['invalid_json', 'ok']);
  });

  it('falls back to the next provider when 1-shot repair also produces invalid JSON', async () => {
    const paidComplete = vi.fn().mockResolvedValue({
      text: 'not even json at all',
      inputTokens: 150,
      outputTokens: 20,
    });
    const freeComplete = vi.fn().mockResolvedValue({
      text: '{"action":"play_card","targetId":"idol-1"}',
      inputTokens: 150,
      outputTokens: 25,
    });

    const router = createLLMRouter({
      adapters: [
        createFakeAdapter({ id: 'gemini_paid', complete: paidComplete }),
        createFakeAdapter({ id: 'gemini_free', complete: freeComplete }),
      ],
    });

    const res = await router.complete(
      makeRequest({ tier: 'decision', schema: ActionSchema }),
    );

    // Exactly 1 initial attempt + 1 repair attempt on provider 1, then cascade to provider 2
    expect(paidComplete).toHaveBeenCalledTimes(2);
    expect(freeComplete).toHaveBeenCalledTimes(1);
    expect(res.provider).toBe('gemini_free');
    expect(res.data).toEqual({ action: 'play_card', targetId: 'idol-1' });
    expect(res.usage.fallbackUsed).toBe(true);
    expect(res.attempts.map((a) => [a.provider, a.status])).toEqual([
      ['gemini_paid', 'invalid_json'],
      ['gemini_paid', 'invalid_json'],
      ['gemini_free', 'ok'],
    ]);
  });
});

describe('createLLMRouter onUsage telemetry hook', () => {
  it('emits accurate token counts, costUsd, latencyMs, and fallbackUsed', async () => {
    let clock = 10_000;
    const usageRecords: LLMUsageRecord[] = [];

    const paidComplete = vi.fn().mockImplementation(async () => {
      clock += 345;
      return {
        text: 'A tense hush sweeps over tribal council.',
        inputTokens: 1_000,
        outputTokens: 500,
      };
    });

    const router = createLLMRouter({
      adapters: [createFakeAdapter({ id: 'gemini_paid', complete: paidComplete })],
      now: () => clock,
      onUsage: (record) => {
        usageRecords.push(record);
      },
    });

    const res = await router.complete(
      makeRequest({
        seasonId: 'season-42',
        round: 3,
        slot: 2,
        tier: 'scramble',
      }),
    );

    expect(usageRecords).toHaveLength(1);
    expect(usageRecords[0]).toEqual({
      seasonId: 'season-42',
      round: 3,
      slot: 2,
      tier: 'scramble',
      provider: 'gemini_paid',
      model: '3.5-flash-lite',
      inputTokens: 1_000,
      outputTokens: 500,
      // (1000/1e6)*0.10 + (500/1e6)*0.40 = 0.0001 + 0.0002 = 0.0003
      costUsd: 0.0003,
      latencyMs: 345,
      fallbackUsed: false,
    });
    expect(res.usage).toEqual(usageRecords[0]);
  });

  it('falls back to estimateTokens when a provider returns 0 tokens', async () => {
    const usageRecords: LLMUsageRecord[] = [];
    const freeComplete = vi.fn().mockResolvedValue({
      text: '12345678',
      inputTokens: 0,
      outputTokens: 0,
    });

    const router = createLLMRouter({
      adapters: [createFakeAdapter({ id: 'gemini_free', complete: freeComplete })],
      onUsage: (record) => {
        usageRecords.push(record);
      },
    });

    await router.complete(
      makeRequest({
        systemPrompt: '1234',
        userPrompt: '12345678',
      }),
    );

    expect(usageRecords[0]?.inputTokens).toBeGreaterThan(0);
    expect(usageRecords[0]?.outputTokens).toBe(2);
    expect(usageRecords[0]?.costUsd).toBe(0);
  });
});
