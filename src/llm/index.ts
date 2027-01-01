import { createMockBrain } from './mock-brain';
import {
  createGeminiAdapter,
  type GeminiAdapterOptions,
} from './providers/gemini';
import { createGroqAdapter, type GroqAdapterOptions } from './providers/groq';
import type { FetchImpl } from './providers/http';
import {
  createOpenRouterAdapter,
  type OpenRouterAdapterOptions,
} from './providers/openrouter';
import { createLLMRouter } from './router';
import {
  DEFAULT_PROVIDER_ORDER,
  type LLMProviderAdapter,
  type LLMRouter,
  type LLMRouterOptions,
} from './types';

export * from './types';
export * from './pricing';
export * from './mock-brain';
export * from './router';
export {
  createGeminiAdapter,
  DEFAULT_GEMINI_BASE_URL,
  DEFAULT_GEMINI_FREE_MODEL,
  DEFAULT_GEMINI_PAID_MODELS,
  type GeminiAdapterOptions,
  type GeminiProviderId,
} from './providers/gemini';
export {
  createOpenRouterAdapter,
  DEFAULT_OPENROUTER_FREE_MODEL,
  DEFAULT_OPENROUTER_URL,
  type OpenRouterAdapterOptions,
} from './providers/openrouter';
export {
  createGroqAdapter,
  DEFAULT_GROQ_FREE_MODEL,
  DEFAULT_GROQ_URL,
  type GroqAdapterOptions,
} from './providers/groq';
export type { FetchImpl } from './providers/http';

export interface DefaultAdaptersOptions {
  /** Shared `fetch` implementation injected into all HTTP provider adapters (for testing). */
  fetchImpl?: FetchImpl;
  geminiPaid?: Omit<GeminiAdapterOptions, 'id'>;
  geminiFree?: Omit<GeminiAdapterOptions, 'id'>;
  openrouter?: OpenRouterAdapterOptions;
  groq?: GroqAdapterOptions;
  mockBrain?: LLMProviderAdapter;
}

/**
 * Creates the default provider adapter cascade in priority order:
 * `gemini_paid` -> `gemini_free` -> `openrouter_free` -> `groq_free` -> `mock`.
 */
export function createDefaultAdapters(
  options: DefaultAdaptersOptions = {},
): LLMProviderAdapter[] {
  const sharedFetch = options.fetchImpl;
  return [
    createGeminiAdapter({
      ...options.geminiPaid,
      id: 'gemini_paid',
      fetchImpl: options.geminiPaid?.fetchImpl ?? sharedFetch,
    }),
    createGeminiAdapter({
      ...options.geminiFree,
      id: 'gemini_free',
      fetchImpl: options.geminiFree?.fetchImpl ?? sharedFetch,
    }),
    createOpenRouterAdapter({
      ...options.openrouter,
      fetchImpl: options.openrouter?.fetchImpl ?? sharedFetch,
    }),
    createGroqAdapter({
      ...options.groq,
      fetchImpl: options.groq?.fetchImpl ?? sharedFetch,
    }),
    options.mockBrain ?? createMockBrain(),
  ];
}

export interface DefaultLLMRouterOptions
  extends Omit<LLMRouterOptions, 'adapters'> {
  adapters?: readonly LLMProviderAdapter[];
  adapterOptions?: DefaultAdaptersOptions;
}

/**
 * Creates an `LLMRouter` pre-wired with the default provider cascade.
 */
export function createDefaultLLMRouter(
  options: DefaultLLMRouterOptions = {},
): LLMRouter {
  const { adapterOptions, adapters, providerOrder, mockBrain, ...routerOpts } =
    options;
  return createLLMRouter({
    ...routerOpts,
    providerOrder: providerOrder ?? DEFAULT_PROVIDER_ORDER,
    mockBrain,
    adapters:
      adapters ??
      createDefaultAdapters({
        ...adapterOptions,
        mockBrain: adapterOptions?.mockBrain ?? mockBrain,
      }),
  });
}
