import type { ProviderId } from './types';

export interface TokenPricingPer1M {
  inputPer1M: number;
  outputPer1M: number;
}

const ZERO_PRICING: Readonly<TokenPricingPer1M> = Object.freeze({
  inputPer1M: 0,
  outputPer1M: 0,
});

/**
 * Fallback rate for unknown paid Gemini models so cost metering never under-reports.
 */
const DEFAULT_PAID_PRICING: Readonly<TokenPricingPer1M> = Object.freeze({
  inputPer1M: 0.3,
  outputPer1M: 1.2,
});

/**
 * Cost per 1,000,000 input/output tokens in USD.
 * Covers Gemini paid tiers (`helium`, `3.5-flash-lite`, `decision-2`), free tiers (`0`),
 * and local `mock` (`0`).
 */
export const MODEL_PRICING_PER_1M: Readonly<Record<string, TokenPricingPer1M>> =
  Object.freeze({
    helium: { inputPer1M: 1.25, outputPer1M: 5.0 },
    '3.5-flash-lite': { inputPer1M: 0.1, outputPer1M: 0.4 },
    'decision-2': { inputPer1M: 0.075, outputPer1M: 0.3 },
    'gemini-free': ZERO_PRICING,
    'openrouter-free': ZERO_PRICING,
    'groq-free': ZERO_PRICING,
    mock: ZERO_PRICING,
  });

const FREE_PROVIDERS: ReadonlySet<ProviderId> = new Set<ProviderId>([
  'gemini_free',
  'openrouter_free',
  'groq_free',
  'mock',
]);

function normalizeModelKey(model: string): string {
  return model.trim().toLowerCase();
}

/**
 * Resolves the USD-per-1M-tokens pricing entry for a `(provider, model)` pair.
 */
export function getModelPricing(
  provider: ProviderId,
  model: string,
): TokenPricingPer1M {
  if (FREE_PROVIDERS.has(provider)) {
    return ZERO_PRICING;
  }

  const normalized = normalizeModelKey(model);
  if (normalized.endsWith(':free') || normalized.startsWith('mock')) {
    return ZERO_PRICING;
  }

  const exact = MODEL_PRICING_PER_1M[normalized];
  if (exact) {
    return exact;
  }

  // Match canonical model keys even when prefixed (e.g., `models/helium` or `google/3.5-flash-lite`).
  const stripped = normalized.includes('/')
    ? normalized.slice(normalized.lastIndexOf('/') + 1)
    : normalized;
  const strippedMatch = MODEL_PRICING_PER_1M[stripped];
  if (strippedMatch) {
    return strippedMatch;
  }

  for (const [key, pricing] of Object.entries(MODEL_PRICING_PER_1M)) {
    if (stripped.includes(key)) {
      return pricing;
    }
  }

  return DEFAULT_PAID_PRICING;
}

function sanitizeTokenCount(tokens: number): number {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return 0;
  }
  return tokens;
}

/**
 * Estimates non-negative USD cost for an LLM completion, rounded cleanly to 8 decimal places
 * to preserve micro-cent accuracy without floating-point noise.
 */
export function estimateCostUsd(
  provider: ProviderId,
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const pricing = getModelPricing(provider, model);
  if (pricing.inputPer1M === 0 && pricing.outputPer1M === 0) {
    return 0;
  }

  const safeInput = sanitizeTokenCount(inputTokens);
  const safeOutput = sanitizeTokenCount(outputTokens);
  const rawCost =
    (safeInput / 1_000_000) * pricing.inputPer1M +
    (safeOutput / 1_000_000) * pricing.outputPer1M;

  if (!Number.isFinite(rawCost) || rawCost <= 0) {
    return 0;
  }

  const rounded = Math.round(rawCost * 1e8) / 1e8;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Lightweight deterministic token estimator (~4 chars per token) used as a fallback
 * when an upstream provider omits usage counts.
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return Math.ceil(text.length / 4);
}
