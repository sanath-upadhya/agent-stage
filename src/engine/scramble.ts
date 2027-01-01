import { z } from 'zod';
import type { LLMResponse, LLMRouter } from '../llm/types';
import {
  buildScrambleContext,
  type AgentSummary,
  type ScrambleContext,
} from './context';
import { canPlayCard, consumeCardCharge, transferCard } from './leverage';
import {
  NOTEBOOK_TOKEN_BUDGET,
  compactNotebook,
  createEmptyNotebook,
  mergeNotebookDelta,
} from './memory';
import { createPrng } from './prng';
import { applyTrustDelta, upsertTrustEdge } from './trust';
import {
  SPECTATOR_AUDIENCE,
  VisibilityZoneSchema,
  type ActionSlot,
  type AgentNotebook,
  type EngineEvent,
  type LeverageCard,
  type TrustEdge,
  type TrustMatrix,
  type VisibilityZone,
} from './types';
import { normalizeAudience } from './zones';

export const MAX_SCRAMBLE_TRUST_DELTA = 35;
export const SCRAMBLE_TRIGGER_WINDOW = 'scramble' as const;

export const ScrambleQuoteSchema = z.object({
  speakerId: z.string().min(1),
  line: z.string().min(1),
});
export type ScrambleQuote = z.infer<typeof ScrambleQuoteSchema>;

export const ScrambleConversationSchema = z.object({
  zone: VisibilityZoneSchema,
  location: z.string().min(1).optional(),
  participantIds: z.array(z.string().min(1)),
  witnessIds: z.array(z.string().min(1)).optional(),
  summary: z.string().min(1),
  quotes: z.array(ScrambleQuoteSchema),
});
export type ScrambleConversation = z.infer<typeof ScrambleConversationSchema>;

export const ScrambleCardActionKindSchema = z.enum([
  'play_clue',
  'transfer',
  'reveal',
  'save',
]);
export type ScrambleCardActionKind = z.infer<
  typeof ScrambleCardActionKindSchema
>;

export const ScrambleCardActionSchema = z.object({
  action: ScrambleCardActionKindSchema,
  cardId: z.string().min(1),
  actorId: z.string().min(1),
  targetAgentId: z.string().min(1).optional(),
  note: z.string().min(1),
});
export type ScrambleCardAction = z.infer<typeof ScrambleCardActionSchema>;

export const ScrambleTrustDeltaSchema = z.object({
  fromAgentId: z.string().min(1),
  toAgentId: z.string().min(1),
  delta: z.number().finite(),
  reason: z.string().min(1),
});
export type ScrambleTrustDelta = z.infer<typeof ScrambleTrustDeltaSchema>;

export const ScrambleNotebookDeltaSchema = z.object({
  agentId: z.string().min(1),
  goal: z.string().optional(),
  addAlliances: z.array(z.string()).optional(),
  removeAlliances: z.array(z.string()).optional(),
  addSuspicions: z.array(z.string()).optional(),
  removeSuspicions: z.array(z.string()).optional(),
  addRecentFacts: z.array(z.string()).optional(),
  nextMove: z.string().optional(),
});
export type ScrambleNotebookDelta = z.infer<typeof ScrambleNotebookDeltaSchema>;

export const ScrambleCutawaySchema = z.object({
  agentId: z.string().min(1),
  line: z.string().min(1),
  mood: z.string().min(1).optional(),
});
export type ScrambleCutaway = z.infer<typeof ScrambleCutawaySchema>;

export const ScrambleOutputSchema = z.object({
  conversations: z.array(ScrambleConversationSchema),
  cardActions: z.array(ScrambleCardActionSchema),
  trustDeltas: z.array(ScrambleTrustDeltaSchema),
  notebookDeltas: z.array(ScrambleNotebookDeltaSchema),
  cutaways: z.array(ScrambleCutawaySchema),
});
export type ScrambleOutput = z.infer<typeof ScrambleOutputSchema>;

export type RejectedActionKind =
  | 'conversation'
  | 'card_action'
  | 'trust_delta'
  | 'notebook_delta'
  | 'cutaway';

export interface RejectedScrambleAction {
  kind: RejectedActionKind;
  reason: string;
  raw: unknown;
}

export interface ScrambleState {
  round: number;
  slot?: ActionSlot;
  agents: readonly AgentSummary[];
  trustEdges: TrustMatrix;
  notebooks: Readonly<Record<string, AgentNotebook>>;
  cards: readonly LeverageCard[];
  nowIso?: string;
  maxTrustDelta?: number;
  notebookMaxTokens?: number;
}

export interface ScrambleInvariantResult {
  events: EngineEvent[];
  updatedTrustEdges: TrustEdge[];
  updatedNotebooks: Record<string, AgentNotebook>;
  updatedCards: LeverageCard[];
  cutaways: ScrambleCutaway[];
  rejectedActions: RejectedScrambleAction[];
}

export interface RunOffScreenScrambleParams {
  seasonId: string;
  round: number;
  slot?: ActionSlot;
  agents: readonly AgentSummary[];
  events: readonly EngineEvent[];
  cards: readonly LeverageCard[];
  trustEdges: TrustMatrix;
  notebooks: Readonly<Record<string, AgentNotebook>>;
  router: LLMRouter;
  seed?: number;
  locations?: readonly string[];
  scenarioPremise?: string;
  recentEventLimit?: number;
  notebookMaxTokens?: number;
  maxTokens?: number;
  temperature?: number;
  forceMock?: boolean;
  seasonBudgetUsd?: number;
  seasonSpentUsd?: number;
  globalSpentUsd?: number;
  nowIso?: string;
}

export interface ScrambleResult extends ScrambleInvariantResult {
  llmResponse: LLMResponse<ScrambleOutput>;
  usedDeterministicFallback: boolean;
  context: ScrambleContext;
}

function clampPerRoundDelta(delta: number, maxAbs: number): number {
  const rounded = Math.round(delta);
  const clamped = Math.max(-maxAbs, Math.min(maxAbs, rounded));
  return clamped === 0 ? 0 : clamped;
}

function uniqueActiveIds(
  ids: readonly string[] | undefined,
  activeSet: ReadonlySet<string>,
): string[] {
  if (!ids || ids.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const rawId of ids) {
    const id = rawId.trim();
    if (id.length > 0 && activeSet.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function hashSeedString(input: string): number {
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

function isEmptyScrambleOutput(output: ScrambleOutput): boolean {
  return (
    output.conversations.length === 0 &&
    output.cardActions.length === 0 &&
    output.trustDeltas.length === 0 &&
    output.notebookDeltas.length === 0 &&
    output.cutaways.length === 0
  );
}

/**
 * Deterministic post-Zod invariant enforcer for off-screen scramble output.
 * - Drops/filters inactive or unknown agents from conversations, card actions,
 *   trust deltas, notebook updates, and cutaways.
 * - Enforces `normalizeAudience(zone, actorId, ...)` on every generated event.
 * - Rejects illegal card actions (wrong owner, consumed card, missing charges,
 *   invalid window, invalid target, self-transfer) and logs them to `rejectedActions`.
 * - Clamps per-round trust deltas to `[-maxTrustDelta, +maxTrustDelta]` (default `-35..+35`).
 * - Merges notebook deltas via `mergeNotebookDelta` keeping every notebook `<= 250` tokens.
 * - Stores cutaways as `zone: 'secret'`, `audienceIds: [agentId, SPECTATOR_AUDIENCE]`.
 */
export function applyScrambleInvariants(
  output: ScrambleOutput,
  state: ScrambleState,
): ScrambleInvariantResult {
  const slot: ActionSlot = state.slot ?? 2;
  const maxTrustDelta = Math.max(
    1,
    Math.floor(state.maxTrustDelta ?? MAX_SCRAMBLE_TRUST_DELTA),
  );
  const notebookMaxTokens = Math.min(
    NOTEBOOK_TOKEN_BUDGET,
    Math.max(0, Math.floor(state.notebookMaxTokens ?? NOTEBOOK_TOKEN_BUDGET)),
  );
  const nowIso = state.nowIso ?? new Date().toISOString();

  const activeAgentIds = new Set(
    state.agents.filter((a) => a.status === 'active').map((a) => a.id),
  );
  const isActive = (id: string | undefined): id is string =>
    typeof id === 'string' && activeAgentIds.has(id);

  const events: EngineEvent[] = [];
  const rejectedActions: RejectedScrambleAction[] = [];

  // 1. Conversations
  for (const conv of output.conversations) {
    const activeParticipants = uniqueActiveIds(
      conv.participantIds,
      activeAgentIds,
    );
    if (activeParticipants.length === 0) {
      rejectedActions.push({
        kind: 'conversation',
        reason: 'Conversation has no active participants',
        raw: conv,
      });
      continue;
    }

    const participantSet = new Set(activeParticipants);
    const activeWitnesses =
      conv.zone === 'witnessed'
        ? uniqueActiveIds(conv.witnessIds, activeAgentIds).filter(
            (id) => !participantSet.has(id),
          )
        : [];

    const validQuotes = conv.quotes
      .filter((q) => participantSet.has(q.speakerId) && q.line.trim().length > 0)
      .map((q) => ({
        speakerId: q.speakerId,
        line: q.line.trim(),
      }));

    const actorId = activeParticipants[0]!;
    const observerIds =
      conv.zone === 'public'
        ? []
        : conv.zone === 'witnessed'
          ? [...activeParticipants.slice(1), ...activeWitnesses]
          : activeParticipants.slice(1);

    const audienceIds = normalizeAudience(conv.zone, actorId, observerIds);

    events.push({
      round: state.round,
      slot,
      kind: 'scramble',
      zone: conv.zone,
      actorId,
      audienceIds,
      payload: {
        location: conv.location?.trim() || null,
        participantIds: activeParticipants,
        witnessIds: activeWitnesses,
        summary: conv.summary.trim(),
        quotes: validQuotes,
      },
    });
  }

  // 2. Card actions
  const workingCards: LeverageCard[] = state.cards.map((card) => ({ ...card }));

  for (const action of output.cardActions) {
    if (!isActive(action.actorId)) {
      rejectedActions.push({
        kind: 'card_action',
        reason: `Actor "${action.actorId}" is not an active agent`,
        raw: action,
      });
      continue;
    }

    const cardIndex = workingCards.findIndex((c) => c.id === action.cardId);
    if (cardIndex === -1) {
      rejectedActions.push({
        kind: 'card_action',
        reason: `Card "${action.cardId}" not found`,
        raw: action,
      });
      continue;
    }

    const card = workingCards[cardIndex]!;
    if (card.ownerAgentId !== action.actorId) {
      rejectedActions.push({
        kind: 'card_action',
        reason: `Agent "${action.actorId}" does not own card "${card.id}"`,
        raw: action,
      });
      continue;
    }

    if (card.consumedAt !== null || card.charges <= 0) {
      rejectedActions.push({
        kind: 'card_action',
        reason: `Card "${card.id}" is already consumed or has no remaining charges`,
        raw: action,
      });
      continue;
    }

    const note = action.note.trim();

    if (action.action === 'save') {
      const audienceIds = normalizeAudience('secret', action.actorId, []);
      events.push({
        round: state.round,
        slot,
        kind: 'card',
        zone: 'secret',
        actorId: action.actorId,
        audienceIds,
        payload: {
          action: 'save',
          cardId: card.id,
          cardKind: card.kind,
          cardLabel: card.label,
          note,
        },
      });
      continue;
    }

    if (action.action === 'transfer') {
      if (!isActive(action.targetAgentId)) {
        rejectedActions.push({
          kind: 'card_action',
          reason: `Transfer target "${action.targetAgentId ?? ''}" is missing or not an active agent`,
          raw: action,
        });
        continue;
      }
      if (action.targetAgentId === action.actorId) {
        rejectedActions.push({
          kind: 'card_action',
          reason: `Agent "${action.actorId}" cannot transfer card "${card.id}" to self`,
          raw: action,
        });
        continue;
      }

      const transferred = transferCard(card, action.targetAgentId);
      workingCards[cardIndex] = transferred;

      const zone: VisibilityZone =
        card.visibility === 'public' ? 'public' : 'secret';
      const audienceIds = normalizeAudience(
        zone,
        action.actorId,
        zone === 'public' ? [] : [action.targetAgentId],
      );

      events.push({
        round: state.round,
        slot,
        kind: 'card',
        zone,
        actorId: action.actorId,
        audienceIds,
        payload: {
          action: 'transfer',
          cardId: card.id,
          cardKind: card.kind,
          cardLabel: card.label,
          targetAgentId: action.targetAgentId,
          note,
        },
      });
      continue;
    }

    if (action.action === 'reveal') {
      if (action.targetAgentId !== undefined) {
        if (!isActive(action.targetAgentId)) {
          rejectedActions.push({
            kind: 'card_action',
            reason: `Reveal target "${action.targetAgentId}" is not an active agent`,
            raw: action,
          });
          continue;
        }
        if (action.targetAgentId === action.actorId) {
          rejectedActions.push({
            kind: 'card_action',
            reason: `Agent "${action.actorId}" cannot privately reveal card "${card.id}" to self`,
            raw: action,
          });
          continue;
        }

        const audienceIds = normalizeAudience('witnessed', action.actorId, [
          action.targetAgentId,
        ]);
        events.push({
          round: state.round,
          slot,
          kind: 'card',
          zone: 'witnessed',
          actorId: action.actorId,
          audienceIds,
          payload: {
            action: 'reveal',
            cardId: card.id,
            cardKind: card.kind,
            cardLabel: card.label,
            targetAgentId: action.targetAgentId,
            note,
          },
        });
      } else {
        workingCards[cardIndex] = { ...card, visibility: 'public' };
        const audienceIds = normalizeAudience('public', action.actorId, []);
        events.push({
          round: state.round,
          slot,
          kind: 'card',
          zone: 'public',
          actorId: action.actorId,
          audienceIds,
          payload: {
            action: 'reveal',
            cardId: card.id,
            cardKind: card.kind,
            cardLabel: card.label,
            note,
          },
        });
      }
      continue;
    }

    // action.action === 'play_clue'
    if (!canPlayCard(card, action.actorId, SCRAMBLE_TRIGGER_WINDOW)) {
      rejectedActions.push({
        kind: 'card_action',
        reason: `Card "${card.id}" cannot be played during "${SCRAMBLE_TRIGGER_WINDOW}" (triggerWindow: "${card.triggerWindow}")`,
        raw: action,
      });
      continue;
    }

    if (
      action.targetAgentId !== undefined &&
      !isActive(action.targetAgentId)
    ) {
      rejectedActions.push({
        kind: 'card_action',
        reason: `Target "${action.targetAgentId}" for play_clue is not an active agent`,
        raw: action,
      });
      continue;
    }

    const consumed = consumeCardCharge(card, nowIso);
    workingCards[cardIndex] = consumed;

    const hasOtherTarget =
      action.targetAgentId !== undefined &&
      action.targetAgentId !== action.actorId;
    const zone: VisibilityZone =
      card.visibility === 'public'
        ? 'public'
        : hasOtherTarget
          ? 'witnessed'
          : 'secret';
    const audienceIds = normalizeAudience(
      zone,
      action.actorId,
      zone === 'witnessed' && action.targetAgentId ? [action.targetAgentId] : [],
    );

    events.push({
      round: state.round,
      slot,
      kind: 'card',
      zone,
      actorId: action.actorId,
      audienceIds,
      payload: {
        action: 'play_clue',
        cardId: card.id,
        cardKind: card.kind,
        cardLabel: card.label,
        targetAgentId: action.targetAgentId ?? null,
        remainingCharges: consumed.charges,
        note,
      },
    });
  }

  // 3. Trust deltas (clamped per pair per round to [-maxTrustDelta, +maxTrustDelta])
  let workingTrustEdges: TrustEdge[] = state.trustEdges.map((edge) => ({
    ...edge,
  }));
  const pairNetDelta = new Map<string, number>();

  for (const td of output.trustDeltas) {
    if (!isActive(td.fromAgentId) || !isActive(td.toAgentId)) {
      rejectedActions.push({
        kind: 'trust_delta',
        reason: `Trust delta references inactive or unknown agent (${td.fromAgentId} -> ${td.toAgentId})`,
        raw: td,
      });
      continue;
    }
    if (td.fromAgentId === td.toAgentId) {
      rejectedActions.push({
        kind: 'trust_delta',
        reason: `Self trust delta for "${td.fromAgentId}" is not allowed`,
        raw: td,
      });
      continue;
    }

    const pairKey = `${td.fromAgentId}\0${td.toAgentId}`;
    const alreadyApplied = pairNetDelta.get(pairKey) ?? 0;
    const clampedRequested = clampPerRoundDelta(td.delta, maxTrustDelta);
    const nextTotal = clampPerRoundDelta(
      alreadyApplied + clampedRequested,
      maxTrustDelta,
    );
    const effectiveDelta = nextTotal - alreadyApplied;
    pairNetDelta.set(pairKey, nextTotal);

    const updatedEdge = applyTrustDelta(
      workingTrustEdges,
      td.fromAgentId,
      td.toAgentId,
      effectiveDelta,
      state.round,
    );
    if (updatedEdge !== null) {
      workingTrustEdges = upsertTrustEdge(workingTrustEdges, updatedEdge);
    }
  }

  // 4. Notebook deltas (guaranteed compacted <= 250 tokens)
  const updatedNotebooks: Record<string, AgentNotebook> = {};
  for (const [agentId, notebook] of Object.entries(state.notebooks)) {
    updatedNotebooks[agentId] = compactNotebook(notebook, notebookMaxTokens);
  }
  for (const agentId of activeAgentIds) {
    if (!(agentId in updatedNotebooks)) {
      updatedNotebooks[agentId] = compactNotebook(
        createEmptyNotebook(),
        notebookMaxTokens,
      );
    }
  }

  for (const nd of output.notebookDeltas) {
    if (!isActive(nd.agentId)) {
      rejectedActions.push({
        kind: 'notebook_delta',
        reason: `Notebook delta targets inactive or unknown agent "${nd.agentId}"`,
        raw: nd,
      });
      continue;
    }

    const current = updatedNotebooks[nd.agentId] ?? createEmptyNotebook();
    const merged = mergeNotebookDelta(
      current,
      {
        goal: nd.goal,
        addAlliances: nd.addAlliances,
        removeAlliances: nd.removeAlliances,
        addSuspicions: nd.addSuspicions,
        removeSuspicions: nd.removeSuspicions,
        addRecentFacts: nd.addRecentFacts,
        nextMove: nd.nextMove,
      },
      notebookMaxTokens,
    );
    updatedNotebooks[nd.agentId] = merged.notebook;
  }

  // 5. Cutaways (always zone: 'secret', audienceIds: [agentId, SPECTATOR_AUDIENCE])
  const cutaways: ScrambleCutaway[] = [];

  for (const cutaway of output.cutaways) {
    if (!isActive(cutaway.agentId)) {
      rejectedActions.push({
        kind: 'cutaway',
        reason: `Cutaway references inactive or unknown agent "${cutaway.agentId}"`,
        raw: cutaway,
      });
      continue;
    }

    const line = cutaway.line.trim();
    if (line.length === 0) {
      rejectedActions.push({
        kind: 'cutaway',
        reason: `Cutaway for "${cutaway.agentId}" has empty line`,
        raw: cutaway,
      });
      continue;
    }

    const mood = cutaway.mood?.trim() || undefined;
    const normalizedOwner = normalizeAudience('secret', cutaway.agentId, []);
    const audienceIds = [...normalizedOwner, SPECTATOR_AUDIENCE];

    const sanitizedCutaway: ScrambleCutaway =
      mood !== undefined
        ? { agentId: cutaway.agentId, line, mood }
        : { agentId: cutaway.agentId, line };
    cutaways.push(sanitizedCutaway);

    events.push({
      round: state.round,
      slot,
      kind: 'cutaway',
      zone: 'secret',
      actorId: cutaway.agentId,
      audienceIds,
      payload: {
        line,
        mood: mood ?? null,
      },
    });
  }

  return {
    events,
    updatedTrustEdges: workingTrustEdges,
    updatedNotebooks,
    updatedCards: workingCards,
    cutaways,
    rejectedActions,
  };
}

/**
 * Builds the system and user prompts for the single-call off-screen scramble.
 */
export function buildScramblePrompts(context: ScrambleContext): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = [
    'You are the Social AI Engine resolving the Off-Screen Scramble (Slot 2) in a single batched JSON call.',
    'STRICT INFORMATION-ZONE ISOLATION:',
    '- Every agent knows SHARED PUBLIC CONTEXT plus ONLY their own PRIVATE SCOPE.',
    '- NEVER let an agent reference, suspect from, or act upon secret cards, private notebooks, or unwitnessed events inside another agent’s PRIVATE SCOPE.',
    '- Only ACTIVE agents may appear in conversations, cardActions, trustDeltas, notebookDeltas, or cutaways.',
    'OUTPUT RULES:',
    '- Return a single JSON object matching ScrambleOutputSchema: { conversations, cardActions, trustDeltas, notebookDeltas, cutaways }.',
    '- conversations: 2–4 distinct social beats (mix of "secret" whispers, "witnessed" side-huddles with explicit witnessIds, and optional "public" camp moments) with crisp 1-sentence quotes.',
    '- cardActions: only legal actions by the current card owner on unconsumed cards with charges > 0 (action: "play_clue" | "transfer" | "reveal" | "save"). Never transfer a card to self or an eliminated player.',
    `- trustDeltas: directed shifts between active agents clamped to -${MAX_SCRAMBLE_TRUST_DELTA}..+${MAX_SCRAMBLE_TRUST_DELTA}.`,
    '- notebookDeltas: concise updates per active agent (keep each agent notebook under 250 tokens).',
    '- cutaways: 2–3 sharp 1–2 sentence confessional asides (secret from other agents, visible to spectators).',
  ].join('\n');

  const userPrompt = [
    context.promptText,
    '',
    'Resolve this round’s off-screen scramble now and respond ONLY with valid JSON.',
  ].join('\n');

  return { systemPrompt, userPrompt };
}

const DEFAULT_SCRAMBLE_LOCATIONS = [
  'Palm Grove',
  'Water Well',
  'Rocky Cove',
  'Campfire Edge',
  'Shelter Shade',
] as const;

const CUTAWAY_MOODS = [
  'scheming',
  'guarded',
  'confident',
  'uneasy',
  'calculating',
] as const;

/**
 * Deterministic offline scramble synthesizer backed by `createPrng`.
 * Guarantees meaningful social progress (whispers, witnessed huddles, trust shifts,
 * card decisions, notebook updates, and cutaways) when running on `MockBrain`.
 */
export function synthesizeDeterministicScramble(params: {
  seed: number;
  round: number;
  slot?: ActionSlot;
  agents: readonly AgentSummary[];
  cards: readonly LeverageCard[];
  locations?: readonly string[];
}): ScrambleOutput {
  const activeAgents = params.agents.filter((a) => a.status === 'active');
  if (activeAgents.length === 0) {
    return {
      conversations: [],
      cardActions: [],
      trustDeltas: [],
      notebookDeltas: [],
      cutaways: [],
    };
  }

  const prng = createPrng(params.seed);
  const locations =
    params.locations && params.locations.length > 0
      ? params.locations
      : DEFAULT_SCRAMBLE_LOCATIONS;

  const shuffled = prng.shuffle(activeAgents);

  if (shuffled.length === 1) {
    const solo = shuffled[0]!;
    return ScrambleOutputSchema.parse({
      conversations: [
        {
          zone: 'secret',
          location: prng.pick(locations),
          participantIds: [solo.id],
          summary: `${solo.name} quietly reviews the board alone.`,
          quotes: [
            {
              speakerId: solo.id,
              line: 'Stay sharp and protect the endgame.',
            },
          ],
        },
      ],
      cardActions: [],
      trustDeltas: [],
      notebookDeltas: [
        {
          agentId: solo.id,
          addRecentFacts: [`Round ${params.round}: quiet solo prep.`],
          nextMove: 'Hold steady for the final vote.',
        },
      ],
      cutaways: [
        {
          agentId: solo.id,
          line: 'No one left to whisper with—only the finish line matters now.',
          mood: 'focused',
        },
      ],
    });
  }

  const conversations: ScrambleConversation[] = [];
  const trustDeltas: ScrambleTrustDelta[] = [];
  const notebookDeltas: ScrambleNotebookDelta[] = [];
  const cardActions: ScrambleCardAction[] = [];
  const cutaways: ScrambleCutaway[] = [];

  const a = shuffled[0]!;
  const b = shuffled[1]!;
  const decoy = shuffled[shuffled.length - 1]!;
  const secretLoc = prng.pick(locations);

  // Beat 1: Secret 1-on-1 alliance whisper
  conversations.push({
    zone: 'secret',
    location: secretLoc,
    participantIds: [a.id, b.id],
    summary: `${a.name} and ${b.name} trade quiet promises at ${secretLoc} to lock in a vote bloc.`,
    quotes: [
      {
        speakerId: a.id,
        line: `If we hold together tonight, ${decoy.id !== a.id && decoy.id !== b.id ? decoy.name : 'the rest of camp'} will never see it coming.`,
      },
      {
        speakerId: b.id,
        line: 'Agreed—keep it quiet until council, and watch who starts scrambling.',
      },
    ],
  });

  const allianceGainA = prng.int(8, 18);
  const allianceGainB = prng.int(6, 16);
  trustDeltas.push(
    {
      fromAgentId: a.id,
      toAgentId: b.id,
      delta: allianceGainA,
      reason: `Private pact formed at ${secretLoc}`,
    },
    {
      fromAgentId: b.id,
      toAgentId: a.id,
      delta: allianceGainB,
      reason: `Mutual vote commitment with ${a.name}`,
    },
  );

  notebookDeltas.push(
    {
      agentId: a.id,
      addAlliances: [`${b.name} (${b.id})`],
      addRecentFacts: [
        `R${params.round}: Secret pact with ${b.name} at ${secretLoc}.`,
      ],
      nextMove: `Coordinate votes with ${b.name} before council.`,
    },
    {
      agentId: b.id,
      addAlliances: [`${a.name} (${a.id})`],
      addRecentFacts: [
        `R${params.round}: Aligned quietly with ${a.name} at ${secretLoc}.`,
      ],
      nextMove: `Test whether ${a.name} stays loyal through council.`,
    },
  );

  // Beat 2: Witnessed side huddle when >= 3 active agents exist
  if (shuffled.length >= 3) {
    const c = shuffled[2]!;
    const d = shuffled.length >= 4 ? shuffled[3]! : a;
    const witness = shuffled.length >= 5 ? shuffled[4]! : b;
    const witnessedLoc = prng.pick(locations);

    const participants = d.id === c.id ? [c.id, a.id] : [c.id, d.id];
    const witnessList =
      !participants.includes(witness.id) ? [witness.id] : [];

    const partnerName = d.id === c.id ? a.name : d.name;
    const partnerId = d.id === c.id ? a.id : d.id;

    conversations.push({
      zone: 'witnessed',
      location: witnessedLoc,
      participantIds: participants,
      witnessIds: witnessList,
      summary: `${c.name} floats a counter-plan to ${partnerName} near ${witnessedLoc}${witnessList.length > 0 ? ` while ${witness.name} overhears from nearby` : ''}.`,
      quotes: [
        {
          speakerId: c.id,
          line: `Everyone assumes the vote is settled, which makes tonight the cleanest moment to flip it.`,
        },
        {
          speakerId: partnerId,
          line: 'Don’t say another name out loud until we know who actually has the numbers.',
        },
      ],
    });

    const suspicionDrop = -prng.int(6, 15);
    if (witnessList.length > 0) {
      trustDeltas.push({
        fromAgentId: witness.id,
        toAgentId: c.id,
        delta: suspicionDrop,
        reason: `Overheard ${c.name} pitching a counter-plan near ${witnessedLoc}`,
      });
      notebookDeltas.push({
        agentId: witness.id,
        addSuspicions: [`${c.name} (${c.id}) plotting near ${witnessedLoc}`],
        addRecentFacts: [
          `R${params.round}: Witnessed ${c.name} whispering with ${partnerName}.`,
        ],
        nextMove: `Keep an eye on ${c.name} heading into Slot 3.`,
      });
    }

    notebookDeltas.push({
      agentId: c.id,
      addSuspicions: [`${a.name} (${a.id}) may control the majority`],
      addRecentFacts: [
        `R${params.round}: Pitched a counter-plan to ${partnerName}.`,
      ],
      nextMove: `Recruit swing votes before tribal council.`,
    });
  }

  // Beat 3: Public camp tension beat when >= 4 active agents exist
  if (shuffled.length >= 4) {
    const speaker1 = shuffled[shuffled.length - 1]!;
    const speaker2 = shuffled[shuffled.length - 2]!;
    const publicLoc = prng.pick(locations);

    conversations.push({
      zone: 'public',
      location: publicLoc,
      participantIds: [speaker1.id, speaker2.id],
      summary: `${speaker1.name} and ${speaker2.name} trade pointed remarks at ${publicLoc} in front of camp.`,
      quotes: [
        {
          speakerId: speaker1.id,
          line: 'Funny how quiet everyone gets the second someone asks where the votes are going.',
        },
        {
          speakerId: speaker2.id,
          line: 'Relax—if your name is safe, you have nothing to worry about.',
        },
      ],
    });

    trustDeltas.push({
      fromAgentId: speaker1.id,
      toAgentId: speaker2.id,
      delta: -prng.int(4, 12),
      reason: `Public friction at ${publicLoc}`,
    });
  }

  // Optional legal card action for an active owner with an unconsumed card
  const activeSet = new Set(activeAgents.map((ag) => ag.id));
  const playableClueCard = params.cards.find(
    (card) =>
      activeSet.has(card.ownerAgentId) &&
      canPlayCard(card, card.ownerAgentId, SCRAMBLE_TRIGGER_WINDOW),
  );
  if (playableClueCard) {
    cardActions.push({
      action: 'play_clue',
      cardId: playableClueCard.id,
      actorId: playableClueCard.ownerAgentId,
      note: `Used ${playableClueCard.label} quietly during the scramble to gather leverage.`,
    });
  } else {
    const heldCard = params.cards.find(
      (card) =>
        activeSet.has(card.ownerAgentId) &&
        card.consumedAt === null &&
        card.charges > 0,
    );
    if (heldCard) {
      cardActions.push({
        action: 'save',
        cardId: heldCard.id,
        actorId: heldCard.ownerAgentId,
        note: `Keeping ${heldCard.label} hidden until a higher-leverage moment.`,
      });
    }
  }

  // Cutaways (2–3 active agents)
  const cutawayCount = Math.min(3, shuffled.length);
  for (let i = 0; i < cutawayCount; i += 1) {
    const speaker = shuffled[i]!;
    const target = shuffled[(i + 1) % shuffled.length]!;
    const mood = prng.pick(CUTAWAY_MOODS);
    const line =
      i === 0
        ? `${target.name} thinks we are locked in together, and that suits my plan for now.`
        : i === 1
          ? `Everyone is whispering twice as fast before council, so I am trusting actions over promises.`
          : `If ${target.name} tries to steer this vote, I already have a counter-move lined up.`;
    cutaways.push({
      agentId: speaker.id,
      line,
      mood,
    });
  }

  return ScrambleOutputSchema.parse({
    conversations,
    cardActions,
    trustDeltas,
    notebookDeltas,
    cutaways,
  });
}

/**
 * Executes the single-call off-screen scramble slot:
 * 1. Builds a strictly zone-gated `ScrambleContext` for all active agents.
 * 2. Calls `router.complete` **exactly once** with `tier: 'scramble'` and `schema: ScrambleOutputSchema`.
 * 3. If the router fell back to default `MockBrain` (empty output) or lacked structured data,
 *    synthesizes a deterministic scramble via `createPrng` so offline runs still progress.
 * 4. Runs `applyScrambleInvariants` to enforce ownership, zone, clamping, and O(1) memory bounds.
 */
export async function runOffScreenScramble(
  params: RunOffScreenScrambleParams,
): Promise<ScrambleResult> {
  const slot: ActionSlot = params.slot ?? 2;

  const context = buildScrambleContext({
    round: params.round,
    slot,
    agents: params.agents,
    events: params.events,
    cards: params.cards,
    trustEdges: params.trustEdges,
    notebooks: params.notebooks,
    locations: params.locations,
    scenarioPremise: params.scenarioPremise,
    recentEventLimit: params.recentEventLimit,
    notebookMaxTokens: params.notebookMaxTokens,
  });

  const { systemPrompt, userPrompt } = buildScramblePrompts(context);

  const llmResponse = await params.router.complete<ScrambleOutput>({
    seasonId: params.seasonId,
    round: params.round,
    slot,
    tier: 'scramble',
    systemPrompt,
    userPrompt,
    schema: ScrambleOutputSchema,
    maxTokens: params.maxTokens ?? 1800,
    temperature: params.temperature ?? 0.7,
    seed: params.seed,
    forceMock: params.forceMock,
    seasonBudgetUsd: params.seasonBudgetUsd,
    seasonSpentUsd: params.seasonSpentUsd,
    globalSpentUsd: params.globalSpentUsd,
  });

  const rawData = llmResponse.data;
  const usedDeterministicFallback =
    rawData === undefined ||
    (llmResponse.provider === 'mock' && isEmptyScrambleOutput(rawData));

  let effectiveOutput: ScrambleOutput;
  if (usedDeterministicFallback) {
    const derivedSeed = hashSeedString(
      [
        String(params.seed ?? 0),
        params.seasonId,
        String(params.round),
        String(slot),
        'scramble-fallback',
      ].join('\0'),
    );
    effectiveOutput = synthesizeDeterministicScramble({
      seed: derivedSeed,
      round: params.round,
      slot,
      agents: params.agents,
      cards: params.cards,
      locations: context.locations,
    });
  } else {
    effectiveOutput = rawData;
  }

  const sanitized = applyScrambleInvariants(effectiveOutput, {
    round: params.round,
    slot,
    agents: params.agents,
    trustEdges: params.trustEdges,
    notebooks: params.notebooks,
    cards: params.cards,
    nowIso: params.nowIso,
    notebookMaxTokens: params.notebookMaxTokens,
  });

  return {
    ...sanitized,
    llmResponse,
    usedDeterministicFallback,
    context,
  };
}
