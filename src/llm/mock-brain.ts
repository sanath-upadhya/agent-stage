import { createPrng, type SeededPrng } from '../engine/prng';
import { estimateTokens } from './pricing';
import {
  RouterError,
  type LLMCompletionResult,
  type LLMProviderAdapter,
  type LLMRequest,
  type TaskTier,
} from './types';

export interface MockResponderContext {
  req: LLMRequest<unknown>;
  model: string;
  prng: SeededPrng;
  seed: number;
}

export type MockResponderResult =
  | string
  | Record<string, unknown>
  | unknown[]
  | null
  | undefined;

export type MockResponder = (
  ctx: MockResponderContext,
) => MockResponderResult | Promise<MockResponderResult>;

export interface MockBrainOptions {
  /** Optional primary responder checked before registered responders and built-in fallbacks. */
  mockHandler?: MockResponder;
  /** Optional initial list of responders checked in LIFO order. */
  responders?: readonly MockResponder[];
  /** Whether to also consult module-level responders registered via `registerMockResponder`. Default: `true`. */
  useGlobalResponders?: boolean;
}

export interface MockBrainAdapter extends LLMProviderAdapter {
  readonly id: 'mock';
  registerMockResponder(responder: MockResponder): () => void;
  clearMockResponders(): void;
}

const globalMockResponders: MockResponder[] = [];

/**
 * Registers a module-level mock responder consulted by default `MockBrain` instances.
 * Returns an unsubscribe function to cleanly remove the responder (ideal for tests).
 */
export function registerMockResponder(responder: MockResponder): () => void {
  globalMockResponders.push(responder);
  return () => {
    const idx = globalMockResponders.lastIndexOf(responder);
    if (idx !== -1) {
      globalMockResponders.splice(idx, 1);
    }
  };
}

/**
 * Clears all module-level mock responders.
 */
export function clearMockResponders(): void {
  globalMockResponders.length = 0;
}

/**
 * Deterministic 32-bit FNV-1a hash with Murmur3 finalizer for strong avalanche
 * across small seed/prompt differences.
 */
export function hashStringToUint32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/**
 * Derives a deterministic 32-bit seed from `req.seed` and the prompt/request context.
 */
export function deriveMockSeed(req: LLMRequest<unknown>): number {
  const baseSeed = req.seed ?? 0;
  const fingerprint = [
    String(baseSeed),
    req.seasonId,
    String(req.round),
    String(req.slot),
    req.tier,
    req.systemPrompt,
    req.userPrompt,
  ].join('\0');
  return hashStringToUint32(fingerprint);
}

const NARRATIVE_OPENERS = [
  'Embers crackle across the shoreline as quiet glances pass between campmates.',
  'A hush settles over camp while alliances test each other in low voices.',
  'Lantern light flickers along the treeline as uneasy smiles hide sharp calculations.',
  'Waves lap softly against the cove while everyone weighs who can still be trusted.',
  'The evening breeze carries half-heard promises from the shelter to the firepit.',
  'Shadows stretch across the sand as unspoken rivalries edge closer to the surface.',
  'Smoke drifts upward into the dusk while rival factions measure the room.',
  'At the edge of the clearing, nervous laughter gives way to guarded strategy.',
] as const;

const NARRATIVE_OBSERVATIONS = [
  'Nobody wants to blink first before the vote takes shape.',
  'Every casual conversation feels like a veiled audition for the majority.',
  'Two whispered side-deals threaten to upend what looked like a safe plan.',
  'Old loyalties are cracking under the weight of tonight’s stakes.',
  'Someone is clearly holding back a card they are not ready to show.',
  'The quietest voice at camp may already be steering the next blindside.',
  'Trust looks paper-thin once the immunity necklace is no longer in reach.',
  'Everyone claims the plan is locked, which means nobody believes it is.',
] as const;

const NARRATIVE_CONFESSIONALS = [
  '"Let them think I am following along—tonight the board flips."',
  '"I hear my name floating around, and I have no intention of going quietly."',
  '"Smile at the fire, count the votes, and never trust a promise made at sunset."',
  '"If they leave me an opening, I am taking the shot before they can regroup."',
  '"Right now, staying invisible is worth more than winning an argument."',
  '"They think they have the numbers, but they haven’t checked who’s actually loyal."',
  '"One cracked alliance is all I need to survive another round."',
  '"Keep your head down, watch who whispers twice, and strike on slot three."',
] as const;

const DECISION_LINES = [
  'Locking in the safest majority target while preserving remaining leverage.',
  'Splitting the vote reduces idol exposure without breaking the core pact.',
  'Holding advantage cards in reserve until the numbers tighten next round.',
  'Pivoting to the loudest strategic threat before they consolidate control.',
  'Staying aligned with the swing vote to avoid drawing unnecessary suspicion.',
  'Playing cautiously now to secure jury goodwill and endgame flexibility.',
  'Testing the outer alliance by nudging the consensus toward a decoy name.',
  'Committing to the blindside window while rivals expect a routine vote.',
] as const;

const SCRAMBLE_LINES = [
  'Quiet pair-offs behind the palms test whether the majority will actually hold.',
  'Rapid whispers near the water well trade half-truths for provisional votes.',
  'A late-afternoon huddle tries to patch a rumor before council convenes.',
  'Subtle nods across the clearing signal a last-minute shift in priorities.',
  'Conflicting stories circulate around camp as players verify their allies.',
  'Two uneasy partners compare notes while keeping one eye on the treeline.',
  'A bold pitch at the beach forces everyone to recalculate their backup plan.',
  'Side conversations multiply fast as each faction hunts for a swing vote.',
] as const;

function buildPlainTextReply(tier: TaskTier, prng: SeededPrng): string {
  switch (tier) {
    case 'decision':
      return `${prng.pick(DECISION_LINES)} ${prng.pick(NARRATIVE_CONFESSIONALS)}`;
    case 'scramble':
      return `${prng.pick(SCRAMBLE_LINES)} ${prng.pick(NARRATIVE_OBSERVATIONS)}`;
    case 'narrative':
    default:
      return `${prng.pick(NARRATIVE_OPENERS)} ${prng.pick(NARRATIVE_OBSERVATIONS)} ${prng.pick(NARRATIVE_CONFESSIONALS)}`;
  }
}

interface ZodDefLike {
  type?: string;
  shape?: Record<string, unknown>;
  innerType?: unknown;
  element?: unknown;
  entries?: Record<string, unknown>;
  values?: unknown[];
  options?: unknown[];
  defaultValue?: unknown;
  valueType?: unknown;
}

function getZodDef(schema: unknown): ZodDefLike | null {
  if (typeof schema !== 'object' || schema === null) {
    return null;
  }
  const record = schema as Record<string, unknown>;
  const def = record.def ?? (record._zod as Record<string, unknown> | undefined)?.def;
  if (typeof def !== 'object' || def === null) {
    return null;
  }
  return def as ZodDefLike;
}

const SAMPLE_WORDS = [
  'ember',
  'tide',
  'cove',
  'spark',
  'pact',
  'whisper',
  'torch',
  'shore',
  'signal',
  'drift',
] as const;

/**
 * Best-effort deterministic JSON synthesizer for common Zod schemas when no custom
 * mock responder was registered. Always returns deterministic values from `prng`.
 */
export function synthesizeValueFromZodSchema(
  schema: unknown,
  prng: SeededPrng,
  depth = 0,
): unknown {
  if (depth > 8) {
    return null;
  }
  const def = getZodDef(schema);
  if (!def?.type) {
    return {
      ok: true,
      note: buildPlainTextReply('decision', prng),
    };
  }

  switch (def.type) {
    case 'string':
      return `${prng.pick(SAMPLE_WORDS)}-${prng.int(100, 999)}`;
    case 'number':
    case 'int':
      return prng.int(0, 100);
    case 'boolean':
      return prng.next() >= 0.5;
    case 'literal': {
      if (Array.isArray(def.values) && def.values.length > 0) {
        return prng.pick(def.values);
      }
      return null;
    }
    case 'enum': {
      if (def.entries && typeof def.entries === 'object') {
        const vals = Object.values(def.entries);
        if (vals.length > 0) {
          return prng.pick(vals);
        }
      }
      if (Array.isArray(def.values) && def.values.length > 0) {
        return prng.pick(def.values);
      }
      return 'default';
    }
    case 'null':
      return null;
    case 'undefined':
      return undefined;
    case 'optional':
      return def.innerType !== undefined
        ? synthesizeValueFromZodSchema(def.innerType, prng, depth + 1)
        : undefined;
    case 'nullable':
      return def.innerType !== undefined
        ? synthesizeValueFromZodSchema(def.innerType, prng, depth + 1)
        : null;
    case 'default':
    case 'prefault':
      if (typeof def.defaultValue === 'function') {
        return (def.defaultValue as () => unknown)();
      }
      if (def.defaultValue !== undefined) {
        return def.defaultValue;
      }
      return def.innerType !== undefined
        ? synthesizeValueFromZodSchema(def.innerType, prng, depth + 1)
        : null;
    case 'array':
      return [];
    case 'record':
      return {};
    case 'union': {
      if (Array.isArray(def.options) && def.options.length > 0) {
        return synthesizeValueFromZodSchema(
          prng.pick(def.options),
          prng,
          depth + 1,
        );
      }
      return null;
    }
    case 'object': {
      const out: Record<string, unknown> = {};
      if (def.shape && typeof def.shape === 'object') {
        for (const [key, fieldSchema] of Object.entries(def.shape)) {
          const val = synthesizeValueFromZodSchema(
            fieldSchema,
            prng,
            depth + 1,
          );
          if (val !== undefined) {
            out[key] = val;
          }
        }
      }
      return out;
    }
    default:
      return null;
  }
}

function buildDefaultStructuredFallback(
  req: LLMRequest<unknown>,
  prng: SeededPrng,
  seed: number,
): string {
  if (req.schema) {
    try {
      const synthesized = synthesizeValueFromZodSchema(req.schema, prng);
      const parsed = req.schema.safeParse(synthesized);
      if (parsed.success) {
        return JSON.stringify(parsed.data);
      }
    } catch {
      // Fall through to generic deterministic JSON smoke fallback.
    }
  }

  return JSON.stringify({
    ok: true,
    tier: req.tier,
    round: req.round,
    slot: req.slot,
    seed,
    summary: buildPlainTextReply(req.tier, prng),
  });
}

function serializeResponderResult(result: Exclude<MockResponderResult, undefined>): string {
  if (typeof result === 'string') {
    return result;
  }
  return JSON.stringify(result);
}

/**
 * Creates a deterministic, zero-cost local `MockBrain` adapter backed by `createPrng`.
 */
export function createMockBrain(
  options: MockBrainOptions = {},
): MockBrainAdapter {
  const instanceResponders: MockResponder[] = [
    ...(options.responders ?? []),
  ];
  const useGlobalResponders = options.useGlobalResponders ?? true;

  const adapter: MockBrainAdapter = {
    id: 'mock',

    isAvailable(): boolean {
      return true;
    },

    defaultModel(tier: TaskTier): string {
      return `mock-${tier}`;
    },

    registerMockResponder(responder: MockResponder): () => void {
      instanceResponders.push(responder);
      return () => {
        const idx = instanceResponders.lastIndexOf(responder);
        if (idx !== -1) {
          instanceResponders.splice(idx, 1);
        }
      };
    },

    clearMockResponders(): void {
      instanceResponders.length = 0;
    },

    async complete(
      req: LLMRequest<unknown>,
      model: string,
      signal: AbortSignal,
    ): Promise<LLMCompletionResult> {
      if (signal.aborted) {
        throw new RouterError('MockBrain request aborted', 'timeout');
      }

      const seed = deriveMockSeed(req);
      const prng = createPrng(seed);
      const ctx: MockResponderContext = { req, model, prng, seed };

      let text: string | undefined;

      // 1. Check injected mockHandler first
      if (options.mockHandler) {
        const result = await options.mockHandler(ctx);
        if (result !== undefined) {
          text = serializeResponderResult(result);
        }
      }

      // 2. Check instance-level registered responders (most recently registered first)
      if (text === undefined) {
        for (let i = instanceResponders.length - 1; i >= 0; i -= 1) {
          const result = await instanceResponders[i]!(ctx);
          if (result !== undefined) {
            text = serializeResponderResult(result);
            break;
          }
        }
      }

      // 3. Check global registered responders (most recently registered first)
      if (text === undefined && useGlobalResponders) {
        for (let i = globalMockResponders.length - 1; i >= 0; i -= 1) {
          const result = await globalMockResponders[i]!(ctx);
          if (result !== undefined) {
            text = serializeResponderResult(result);
            break;
          }
        }
      }

      // 4. Deterministic built-in fallback
      if (text === undefined) {
        text = req.schema
          ? buildDefaultStructuredFallback(req, prng, seed)
          : buildPlainTextReply(req.tier, prng);
      }

      const inputTokens =
        estimateTokens(req.systemPrompt) + estimateTokens(req.userPrompt);
      const outputTokens = estimateTokens(text);

      return {
        text,
        inputTokens,
        outputTokens,
      };
    },
  };

  return adapter;
}
