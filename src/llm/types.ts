import type { ZodType } from 'zod';

export type TaskTier = 'decision' | 'scramble' | 'narrative';

export const TASK_TIERS: readonly TaskTier[] = [
  'decision',
  'scramble',
  'narrative',
] as const;

export type ProviderId =
  | 'gemini_paid'
  | 'gemini_free'
  | 'openrouter_free'
  | 'groq_free'
  | 'mock';

export const DEFAULT_PROVIDER_ORDER: readonly ProviderId[] = [
  'gemini_paid',
  'gemini_free',
  'openrouter_free',
  'groq_free',
  'mock',
] as const;

export interface LLMRequest<T = unknown> {
  seasonId: string;
  round: number;
  slot: number;
  tier: TaskTier;
  systemPrompt: string;
  userPrompt: string;
  /** When provided, router extracts JSON and validates/parses output against this schema. */
  schema?: ZodType<T>;
  maxTokens?: number;
  temperature?: number;
  /** Deterministic seed forwarded to MockBrain. */
  seed?: number;
  /** Skip external providers and execute directly on MockBrain. */
  forceMock?: boolean;
  /** Optional per-request overrides for budget guard evaluation. */
  seasonBudgetUsd?: number;
  seasonSpentUsd?: number;
  globalSpentUsd?: number;
}

/**
 * Mirrors the `llm_usage` SQLite table columns (camelCase) so router hooks
 * can map directly into `createUsageRepository(db).record(...)`.
 */
export interface LLMUsageRecord {
  seasonId: string;
  round: number;
  slot: number;
  tier: TaskTier;
  provider: ProviderId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  fallbackUsed: boolean;
}

export type LLMAttemptStatus =
  | 'ok'
  | 'error'
  | 'skipped_circuit'
  | 'skipped_budget'
  | 'invalid_json';

export interface LLMAttempt {
  provider: ProviderId;
  model: string;
  status: LLMAttemptStatus;
  error?: string;
}

export interface LLMResponse<T = unknown> {
  text: string;
  data?: T;
  provider: ProviderId;
  model: string;
  usage: LLMUsageRecord;
  attempts: LLMAttempt[];
}

export interface LLMCompletionResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export interface LLMProviderAdapter {
  readonly id: ProviderId;
  isAvailable(tier: TaskTier): boolean;
  defaultModel(tier: TaskTier): string;
  complete(
    req: LLMRequest<unknown>,
    model: string,
    signal: AbortSignal,
  ): Promise<LLMCompletionResult>;
}

export type RouterErrorKind =
  | 'rate_limit'
  | 'timeout'
  | 'server_error'
  | 'invalid_json'
  | 'auth'
  | 'unknown';

export interface RouterErrorOptions {
  retryAfterMs?: number;
  statusCode?: number;
  cause?: unknown;
}

export class RouterError extends Error {
  readonly kind: RouterErrorKind;
  readonly retryAfterMs?: number;
  readonly statusCode?: number;

  constructor(
    message: string,
    kind: RouterErrorKind,
    options?: RouterErrorOptions,
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'RouterError';
    this.kind = kind;
    this.retryAfterMs = options?.retryAfterMs;
    this.statusCode = options?.statusCode;
  }
}

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface ProviderCircuitStatus {
  provider: ProviderId;
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  cooldownUntil: number | null;
  lastError?: string;
  available: boolean;
  availableByTier: Record<TaskTier, boolean>;
}

export interface SpendSnapshot {
  seasonSpentUsd: number;
  globalSpentUsd: number;
}

export interface LLMRouterOptions {
  adapters?: readonly LLMProviderAdapter[];
  providerOrder?: readonly ProviderId[];
  mockBrain?: LLMProviderAdapter;
  seasonBudgetUsd?: number;
  globalBudgetUsd?: number;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  circuitBreakerThreshold?: number;
  circuitBreakerCooldownMs?: number;
  onUsage?: (record: LLMUsageRecord) => void | Promise<void>;
  getSpendSnapshot?: (
    seasonId: string,
  ) => SpendSnapshot | Promise<SpendSnapshot>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface LLMRouter {
  complete<T = unknown>(req: LLMRequest<T>): Promise<LLMResponse<T>>;
  getCircuitStatus(): ProviderCircuitStatus[];
  resetCircuits(): void;
}
