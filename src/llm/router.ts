import type { ZodError, ZodType } from 'zod';
import {
  createMockBrain,
  deriveMockSeed,
  synthesizeValueFromZodSchema,
} from './mock-brain';
import { createPrng } from '../engine/prng';
import { estimateCostUsd, estimateTokens } from './pricing';
import {
  DEFAULT_PROVIDER_ORDER,
  RouterError,
  TASK_TIERS,
  type CircuitState,
  type LLMAttempt,
  type LLMCompletionResult,
  type LLMProviderAdapter,
  type LLMRequest,
  type LLMResponse,
  type LLMRouter,
  type LLMRouterOptions,
  type LLMUsageRecord,
  type ProviderCircuitStatus,
  type ProviderId,
  type RouterErrorKind,
  type TaskTier,
} from './types';

export const DEFAULT_SEASON_BUDGET_USD = 0.4;
export const DEFAULT_GLOBAL_BUDGET_USD = 9.0;
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_RETRIES = 1;
export const DEFAULT_RETRY_BASE_DELAY_MS = 100;
export const DEFAULT_CIRCUIT_BREAKER_THRESHOLD = 3;
export const DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS = 60_000;

const MAX_RETRY_WAIT_MS = 2_000;
const MAX_REPAIR_SNIPPET_CHARS = 4_000;

interface CircuitRecord {
  consecutiveFailures: number;
  openedAt: number | null;
  cooldownUntil: number | null;
  lastError?: string;
}

const TRANSIENT_ERROR_KINDS: ReadonlySet<RouterErrorKind> = new Set([
  'rate_limit',
  'server_error',
  'timeout',
]);

const CIRCUIT_TRIPPING_KINDS: ReadonlySet<RouterErrorKind> = new Set([
  'rate_limit',
  'server_error',
  'timeout',
  'auth',
  'unknown',
]);

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getStatusCodeFromError(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }
  const rec = err as Record<string, unknown>;
  if (typeof rec.statusCode === 'number') {
    return rec.statusCode;
  }
  if (typeof rec.status === 'number') {
    return rec.status;
  }
  return undefined;
}

/**
 * Normalizes any thrown value from a provider adapter into a typed `RouterError`.
 */
export function normalizeRouterError(err: unknown): RouterError {
  if (err instanceof RouterError) {
    return err;
  }

  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') {
      return new RouterError(
        err.message || 'LLM provider request timed out',
        'timeout',
        { cause: err },
      );
    }

    const status = getStatusCodeFromError(err);
    if (status === 429) {
      return new RouterError(err.message || 'Rate limited (429)', 'rate_limit', {
        statusCode: 429,
        cause: err,
      });
    }
    if (status === 401 || status === 403) {
      return new RouterError(
        err.message || `Authentication failed (${status})`,
        'auth',
        { statusCode: status, cause: err },
      );
    }
    if (status === 408) {
      return new RouterError(err.message || 'Request timeout (408)', 'timeout', {
        statusCode: 408,
        cause: err,
      });
    }
    if (status !== undefined && status >= 500 && status <= 599) {
      return new RouterError(
        err.message || `Upstream server error (${status})`,
        'server_error',
        { statusCode: status, cause: err },
      );
    }

    return new RouterError(err.message || 'Unknown provider error', 'unknown', {
      statusCode: status,
      cause: err,
    });
  }

  return new RouterError(String(err), 'unknown', { cause: err });
}

/**
 * Extracts a JSON payload from raw LLM text, cleanly unwrapping markdown
 * ```` ```json ```` / ```` ``` ```` code fences or surrounding commentary.
 */
export function extractJsonText(rawText: string): string {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return '';
  }

  // Prefer explicit ```json fenced blocks, then generic ``` fenced blocks.
  const jsonFenceMatch = /```json\s*([\s\S]*?)```/i.exec(trimmed);
  if (jsonFenceMatch?.[1] !== undefined) {
    return jsonFenceMatch[1].trim();
  }

  const genericFenceMatch = /```\s*([\s\S]*?)```/.exec(trimmed);
  if (genericFenceMatch?.[1] !== undefined) {
    return genericFenceMatch[1].trim();
  }

  // If raw trimmed text starts with `{` or `[`, try it directly first.
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return trimmed;
  }

  // Fallback: locate outer JSON object or array span within prose.
  const firstBrace = trimmed.indexOf('{');
  const firstBracket = trimmed.indexOf('[');
  const startsWithObject =
    firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket);

  if (startsWithObject) {
    const lastBrace = trimmed.lastIndexOf('}');
    if (lastBrace > firstBrace) {
      return trimmed.slice(firstBrace, lastBrace + 1).trim();
    }
  } else if (firstBracket !== -1) {
    const lastBracket = trimmed.lastIndexOf(']');
    if (lastBracket > firstBracket) {
      return trimmed.slice(firstBracket, lastBracket + 1).trim();
    }
  }

  return trimmed;
}

function formatZodError(error: ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
      return `${path}: ${issue.message}`;
    })
    .join('; ');
}

type ValidationResult<T> =
  | { ok: true; data: T; jsonText: string }
  | { ok: false; error: string };

function parseAndValidate<T>(
  rawText: string,
  schema: ZodType<T>,
): ValidationResult<T> {
  const jsonText = extractJsonText(rawText);
  if (jsonText.length === 0) {
    return { ok: false, error: 'Empty response where JSON was expected' };
  }

  let parsedValue: unknown;
  try {
    parsedValue = JSON.parse(jsonText);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Invalid JSON syntax: ${message}` };
  }

  const result = schema.safeParse(parsedValue);
  if (!result.success) {
    return {
      ok: false,
      error: `Schema validation failed: ${formatZodError(result.error)}`,
    };
  }

  return { ok: true, data: result.data, jsonText };
}

function buildRepairPrompt(
  originalUserPrompt: string,
  invalidOutput: string,
  validationError: string,
): string {
  const snippet =
    invalidOutput.length > MAX_REPAIR_SNIPPET_CHARS
      ? `${invalidOutput.slice(0, MAX_REPAIR_SNIPPET_CHARS)}...`
      : invalidOutput;

  return [
    originalUserPrompt,
    '',
    'Your previous response did not match the required JSON schema.',
    `Validation error: ${validationError}`,
    `Previous output:\n${snippet}`,
    'Respond ONLY with a single valid JSON value that fixes the error above. Do not include extra commentary.',
  ].join('\n');
}

function toProviderRequest<T>(
  req: LLMRequest<T>,
  overrideUserPrompt?: string,
): LLMRequest<unknown> {
  return {
    seasonId: req.seasonId,
    round: req.round,
    slot: req.slot,
    tier: req.tier,
    systemPrompt: req.systemPrompt,
    userPrompt: overrideUserPrompt ?? req.userPrompt,
    schema: req.schema as ZodType<unknown> | undefined,
    maxTokens: req.maxTokens,
    temperature: req.temperature,
    seed: req.seed,
    forceMock: req.forceMock,
    seasonBudgetUsd: req.seasonBudgetUsd,
    seasonSpentUsd: req.seasonSpentUsd,
    globalSpentUsd: req.globalSpentUsd,
  };
}

function sanitizeTokenUsage(
  reported: number,
  fallbackText: string,
): number {
  if (Number.isFinite(reported) && reported > 0) {
    return Math.round(reported);
  }
  return estimateTokens(fallbackText);
}

function orderAdapters(
  adapters: readonly LLMProviderAdapter[],
  providerOrder: readonly ProviderId[],
): LLMProviderAdapter[] {
  const orderMap = new Map<ProviderId, number>();
  providerOrder.forEach((id, index) => {
    orderMap.set(id, index);
  });

  return adapters.slice().sort((a, b) => {
    const rankA = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const rankB = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return rankA - rankB;
  });
}

/**
 * Creates a multi-provider LLM router with priority cascade, season/global budget
 * guardrails, circuit breaker protection, per-attempt timeout enforcement,
 * 1-shot Zod JSON repair, usage ledger hooks, and guaranteed `MockBrain` fallback.
 */
export function createLLMRouter(options: LLMRouterOptions = {}): LLMRouter {
  const providerOrder = options.providerOrder ?? DEFAULT_PROVIDER_ORDER;
  const seasonBudgetUsd =
    options.seasonBudgetUsd ?? DEFAULT_SEASON_BUDGET_USD;
  const globalBudgetUsd =
    options.globalBudgetUsd ?? DEFAULT_GLOBAL_BUDGET_USD;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES);
  const retryBaseDelayMs = Math.max(
    0,
    options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS,
  );
  const circuitBreakerThreshold = Math.max(
    1,
    options.circuitBreakerThreshold ?? DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
  );
  const circuitBreakerCooldownMs = Math.max(
    0,
    options.circuitBreakerCooldownMs ?? DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  );
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;

  const initialAdapters = options.adapters ? [...options.adapters] : [];
  const hasMock = initialAdapters.some((adapter) => adapter.id === 'mock');
  if (!hasMock) {
    initialAdapters.push(options.mockBrain ?? createMockBrain());
  }

  const orderedAdapters = orderAdapters(initialAdapters, providerOrder);
  const mockAdapter = orderedAdapters.find((adapter) => adapter.id === 'mock')!;
  const externalAdapters = orderedAdapters.filter(
    (adapter) => adapter.id !== 'mock',
  );

  const circuits = new Map<ProviderId, CircuitRecord>();
  for (const adapter of orderedAdapters) {
    circuits.set(adapter.id, {
      consecutiveFailures: 0,
      openedAt: null,
      cooldownUntil: null,
    });
  }

  function getCircuitRecord(provider: ProviderId): CircuitRecord {
    let record = circuits.get(provider);
    if (!record) {
      record = {
        consecutiveFailures: 0,
        openedAt: null,
        cooldownUntil: null,
      };
      circuits.set(provider, record);
    }
    return record;
  }

  function getCircuitState(provider: ProviderId, timestamp: number): CircuitState {
    if (provider === 'mock') {
      return 'closed';
    }
    const record = getCircuitRecord(provider);
    if (record.cooldownUntil === null) {
      return 'closed';
    }
    if (timestamp < record.cooldownUntil) {
      return 'open';
    }
    return 'half_open';
  }

  function recordSuccess(provider: ProviderId): void {
    if (provider === 'mock') {
      return;
    }
    const record = getCircuitRecord(provider);
    record.consecutiveFailures = 0;
    record.openedAt = null;
    record.cooldownUntil = null;
    record.lastError = undefined;
  }

  function recordFailure(
    provider: ProviderId,
    error: RouterError,
    wasHalfOpen: boolean,
  ): void {
    if (provider === 'mock') {
      return;
    }
    if (!CIRCUIT_TRIPPING_KINDS.has(error.kind)) {
      return;
    }
    const record = getCircuitRecord(provider);
    const timestamp = now();
    record.consecutiveFailures += 1;
    record.lastError = error.message;

    if (wasHalfOpen || record.consecutiveFailures >= circuitBreakerThreshold) {
      record.openedAt = timestamp;
      record.cooldownUntil = timestamp + circuitBreakerCooldownMs;
    }
  }

  async function callWithTimeout(
    adapter: LLMProviderAdapter,
    req: LLMRequest<unknown>,
    model: string,
  ): Promise<LLMCompletionResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
      const onAbort = () => {
        const reason = controller.signal.reason;
        if (reason instanceof RouterError) {
          reject(reason);
        } else {
          reject(
            new RouterError(
              `Provider ${adapter.id} timed out after ${timeoutMs}ms`,
              'timeout',
            ),
          );
        }
      };

      if (controller.signal.aborted) {
        onAbort();
        return;
      }

      controller.signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        controller.abort(
          new RouterError(
            `Provider ${adapter.id} timed out after ${timeoutMs}ms`,
            'timeout',
          ),
        );
      }, timeoutMs);
    });

    const adapterPromise = Promise.resolve().then(() =>
      adapter.complete(req, model, controller.signal),
    );
    // Prevent unhandled rejection if timeout settles before a hanging adapter finishes.
    adapterPromise.catch(() => {});

    try {
      return await Promise.race([adapterPromise, timeoutPromise]);
    } catch (err) {
      throw normalizeRouterError(err);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  async function callWithRetries(
    adapter: LLMProviderAdapter,
    req: LLMRequest<unknown>,
    model: string,
  ): Promise<LLMCompletionResult> {
    let attempt = 0;
    while (true) {
      try {
        return await callWithTimeout(adapter, req, model);
      } catch (err) {
        const routerErr = normalizeRouterError(err);
        const canRetry =
          attempt < maxRetries && TRANSIENT_ERROR_KINDS.has(routerErr.kind);

        if (!canRetry) {
          throw routerErr;
        }

        if (
          routerErr.kind === 'rate_limit' &&
          routerErr.retryAfterMs !== undefined &&
          routerErr.retryAfterMs > MAX_RETRY_WAIT_MS
        ) {
          throw routerErr;
        }

        attempt += 1;
        const delayMs =
          routerErr.retryAfterMs !== undefined
            ? Math.min(routerErr.retryAfterMs, MAX_RETRY_WAIT_MS)
            : retryBaseDelayMs * attempt;
        await sleep(delayMs);
      }
    }
  }

  async function emitResponse<T>(params: {
    req: LLMRequest<T>;
    provider: ProviderId;
    model: string;
    text: string;
    data?: T;
    inputTokens: number;
    outputTokens: number;
    startedAt: number;
    fallbackUsed: boolean;
    attempts: LLMAttempt[];
  }): Promise<LLMResponse<T>> {
    const latencyMs = Math.max(0, Math.round(now() - params.startedAt));
    const costUsd = estimateCostUsd(
      params.provider,
      params.model,
      params.inputTokens,
      params.outputTokens,
    );

    const usage: LLMUsageRecord = {
      seasonId: params.req.seasonId,
      round: params.req.round,
      slot: params.req.slot,
      tier: params.req.tier,
      provider: params.provider,
      model: params.model,
      inputTokens: params.inputTokens,
      outputTokens: params.outputTokens,
      costUsd,
      latencyMs,
      fallbackUsed: params.fallbackUsed,
    };

    if (options.onUsage) {
      await options.onUsage(usage);
    }

    const response: LLMResponse<T> = {
      text: params.text,
      provider: params.provider,
      model: params.model,
      usage,
      attempts: params.attempts,
    };
    if (params.data !== undefined) {
      response.data = params.data;
    }
    return response;
  }

  async function executeOnMock<T>(
    req: LLMRequest<T>,
    startedAt: number,
    fallbackUsed: boolean,
    attempts: LLMAttempt[],
  ): Promise<LLMResponse<T>> {
    const model = mockAdapter.defaultModel(req.tier);
    const providerReq = toProviderRequest(req);
    const basePromptText = `${req.systemPrompt}\n${req.userPrompt}`;

    const initial = await callWithTimeout(mockAdapter, providerReq, model);
    let totalInput = sanitizeTokenUsage(initial.inputTokens, basePromptText);
    let totalOutput = sanitizeTokenUsage(initial.outputTokens, initial.text);
    let finalText = initial.text;
    let parsedData: T | undefined;

    if (req.schema) {
      const firstValidation = parseAndValidate(initial.text, req.schema);
      if (firstValidation.ok) {
        parsedData = firstValidation.data;
      } else {
        attempts.push({
          provider: 'mock',
          model,
          status: 'invalid_json',
          error: firstValidation.error,
        });

        const repairPrompt = buildRepairPrompt(
          req.userPrompt,
          initial.text,
          firstValidation.error,
        );
        const repairReq = toProviderRequest(req, repairPrompt);
        const repaired = await callWithTimeout(mockAdapter, repairReq, model);
        totalInput += sanitizeTokenUsage(
          repaired.inputTokens,
          `${req.systemPrompt}\n${repairPrompt}`,
        );
        totalOutput += sanitizeTokenUsage(repaired.outputTokens, repaired.text);
        finalText = repaired.text;

        const secondValidation = parseAndValidate(repaired.text, req.schema);
        if (secondValidation.ok) {
          parsedData = secondValidation.data;
        } else {
          // Last-resort deterministic synthesis so MockBrain never crashes a round.
          const prng = createPrng(deriveMockSeed(providerReq));
          const synthesized = synthesizeValueFromZodSchema(req.schema, prng);
          const safe = req.schema.safeParse(synthesized);
          if (safe.success) {
            parsedData = safe.data;
            finalText = JSON.stringify(safe.data);
          }
        }
      }
    }

    attempts.push({
      provider: 'mock',
      model,
      status: 'ok',
    });

    return emitResponse({
      req,
      provider: 'mock',
      model,
      text: finalText,
      data: parsedData,
      inputTokens: totalInput,
      outputTokens: totalOutput,
      startedAt,
      fallbackUsed,
      attempts,
    });
  }

  async function complete<T = unknown>(
    req: LLMRequest<T>,
  ): Promise<LLMResponse<T>> {
    const startedAt = now();
    const attempts: LLMAttempt[] = [];

    // 1. Evaluate budget guardrails & forceMock flag
    const effectiveSeasonBudget = req.seasonBudgetUsd ?? seasonBudgetUsd;
    let seasonSpent = req.seasonSpentUsd;
    let globalSpent = req.globalSpentUsd;

    if (
      (seasonSpent === undefined || globalSpent === undefined) &&
      options.getSpendSnapshot
    ) {
      const snapshot = await options.getSpendSnapshot(req.seasonId);
      if (seasonSpent === undefined) {
        seasonSpent = snapshot.seasonSpentUsd;
      }
      if (globalSpent === undefined) {
        globalSpent = snapshot.globalSpentUsd;
      }
    }

    const resolvedSeasonSpent = seasonSpent ?? 0;
    const resolvedGlobalSpent = globalSpent ?? 0;

    const seasonExhausted = resolvedSeasonSpent >= effectiveSeasonBudget;
    const globalExhausted = resolvedGlobalSpent >= globalBudgetUsd;
    const budgetExhausted = seasonExhausted || globalExhausted;

    if (req.forceMock) {
      return executeOnMock(req, startedAt, false, attempts);
    }

    if (budgetExhausted) {
      const reason = seasonExhausted
        ? `Season budget exhausted ($${resolvedSeasonSpent.toFixed(4)} >= $${effectiveSeasonBudget.toFixed(4)})`
        : `Global budget exhausted ($${resolvedGlobalSpent.toFixed(4)} >= $${globalBudgetUsd.toFixed(4)})`;

      for (const adapter of externalAdapters) {
        if (!adapter.isAvailable(req.tier)) {
          continue;
        }
        attempts.push({
          provider: adapter.id,
          model: adapter.defaultModel(req.tier),
          status: 'skipped_budget',
          error: reason,
        });
      }

      return executeOnMock(req, startedAt, true, attempts);
    }

    // 2. Cascade through external providers in priority order
    let hadFallbackTrigger = false;
    const basePromptText = `${req.systemPrompt}\n${req.userPrompt}`;
    const providerReq = toProviderRequest(req);

    for (const adapter of externalAdapters) {
      if (!adapter.isAvailable(req.tier)) {
        continue;
      }

      const model = adapter.defaultModel(req.tier);
      const state = getCircuitState(adapter.id, now());

      if (state === 'open') {
        const record = getCircuitRecord(adapter.id);
        attempts.push({
          provider: adapter.id,
          model,
          status: 'skipped_circuit',
          error: record.lastError
            ? `Circuit breaker open: ${record.lastError}`
            : 'Circuit breaker open',
        });
        hadFallbackTrigger = true;
        continue;
      }

      const wasHalfOpen = state === 'half_open';
      let result: LLMCompletionResult;
      try {
        result = await callWithRetries(adapter, providerReq, model);
      } catch (err) {
        const routerErr = normalizeRouterError(err);
        recordFailure(adapter.id, routerErr, wasHalfOpen);
        attempts.push({
          provider: adapter.id,
          model,
          status: 'error',
          error: routerErr.message,
        });
        hadFallbackTrigger = true;
        continue;
      }

      // Provider responded cleanly over transport; reset circuit breaker failure streak.
      recordSuccess(adapter.id);

      let totalInputTokens = sanitizeTokenUsage(
        result.inputTokens,
        basePromptText,
      );
      let totalOutputTokens = sanitizeTokenUsage(
        result.outputTokens,
        result.text,
      );

      if (!req.schema) {
        attempts.push({
          provider: adapter.id,
          model,
          status: 'ok',
        });
        return emitResponse({
          req,
          provider: adapter.id,
          model,
          text: result.text,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          startedAt,
          fallbackUsed: hadFallbackTrigger,
          attempts,
        });
      }

      // 3. Structured JSON extraction + Zod validation (+ at most 1 repair attempt)
      const firstValidation = parseAndValidate(result.text, req.schema);
      if (firstValidation.ok) {
        attempts.push({
          provider: adapter.id,
          model,
          status: 'ok',
        });
        return emitResponse({
          req,
          provider: adapter.id,
          model,
          text: result.text,
          data: firstValidation.data,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          startedAt,
          fallbackUsed: hadFallbackTrigger,
          attempts,
        });
      }

      attempts.push({
        provider: adapter.id,
        model,
        status: 'invalid_json',
        error: firstValidation.error,
      });

      const repairPrompt = buildRepairPrompt(
        req.userPrompt,
        result.text,
        firstValidation.error,
      );
      const repairReq = toProviderRequest(req, repairPrompt);

      let repairResult: LLMCompletionResult;
      try {
        repairResult = await callWithTimeout(adapter, repairReq, model);
      } catch (err) {
        const routerErr = normalizeRouterError(err);
        recordFailure(adapter.id, routerErr, false);
        attempts.push({
          provider: adapter.id,
          model,
          status: 'error',
          error: routerErr.message,
        });
        hadFallbackTrigger = true;
        continue;
      }

      totalInputTokens += sanitizeTokenUsage(
        repairResult.inputTokens,
        `${req.systemPrompt}\n${repairPrompt}`,
      );
      totalOutputTokens += sanitizeTokenUsage(
        repairResult.outputTokens,
        repairResult.text,
      );

      const repairValidation = parseAndValidate(repairResult.text, req.schema);
      if (repairValidation.ok) {
        attempts.push({
          provider: adapter.id,
          model,
          status: 'ok',
        });
        return emitResponse({
          req,
          provider: adapter.id,
          model,
          text: repairResult.text,
          data: repairValidation.data,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          startedAt,
          fallbackUsed: hadFallbackTrigger,
          attempts,
        });
      }

      attempts.push({
        provider: adapter.id,
        model,
        status: 'invalid_json',
        error: repairValidation.error,
      });
      hadFallbackTrigger = true;
    }

    // 4. Guaranteed MockBrain fallback
    return executeOnMock(req, startedAt, hadFallbackTrigger, attempts);
  }

  function getCircuitStatus(): ProviderCircuitStatus[] {
    const timestamp = now();
    return orderedAdapters.map((adapter) => {
      const record = getCircuitRecord(adapter.id);
      const state = getCircuitState(adapter.id, timestamp);
      const availableByTier = Object.fromEntries(
        TASK_TIERS.map((tier) => [tier, adapter.isAvailable(tier)]),
      ) as Record<TaskTier, boolean>;
      const available = TASK_TIERS.some((tier) => availableByTier[tier]);

      const status: ProviderCircuitStatus = {
        provider: adapter.id,
        state,
        consecutiveFailures: record.consecutiveFailures,
        openedAt: record.openedAt,
        cooldownUntil: record.cooldownUntil,
        available,
        availableByTier,
      };
      if (record.lastError !== undefined) {
        status.lastError = record.lastError;
      }
      return status;
    });
  }

  function resetCircuits(): void {
    for (const adapter of orderedAdapters) {
      circuits.set(adapter.id, {
        consecutiveFailures: 0,
        openedAt: null,
        cooldownUntil: null,
      });
    }
  }

  return {
    complete,
    getCircuitStatus,
    resetCircuits,
  };
}
