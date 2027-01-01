import type { AgentStatus, AgentSummary } from '../../engine/context';
import { canPlayCard, consumeCardCharge } from '../../engine/leverage';
import {
  NOTEBOOK_TOKEN_BUDGET,
  compactNotebook,
  createEmptyNotebook,
  estimateNotebookTokens,
  mergeNotebookDelta,
} from '../../engine/memory';
import { createPrng, type SeededPrng } from '../../engine/prng';
import { runOffScreenScramble } from '../../engine/scramble';
import { clampTrust, getTrustScore } from '../../engine/trust';
import {
  PUBLIC_AUDIENCE,
  SPECTATOR_AUDIENCE,
  type ActionSlot,
  type AgentNotebook,
  type EngineEvent,
  type LeverageCard,
  type TrustEdge,
  type VoteRuleConfig,
} from '../../engine/types';
import {
  getRevoteInput,
  resolveJuryVote,
  resolveVoteRound,
  type Ballot,
  type PlayedVoteCard,
  type VoteRoundInput,
} from '../../engine/voting';
import { normalizeAudience } from '../../engine/zones';
import { createMockBrain, hashStringToUint32 } from '../../llm/mock-brain';
import {
  DEFAULT_SEASON_BUDGET_USD,
  createLLMRouter,
} from '../../llm/router';
import type {
  LLMRouter,
  LLMUsageRecord,
  ProviderId,
  TaskTier,
} from '../../llm/types';
import type {
  CartridgeCastMember,
  ModeStepSummary,
  ScenarioCartridge,
} from '../types';
import {
  loadArenaCartridge,
  loadOutwitIslandCartridge,
} from './cartridge';
import {
  CampSlotOutputSchema,
  JuryDecisionOutputSchema,
  TRIBAL_VOTE_TRIGGER_WINDOW,
  TribalDecisionOutputSchema,
  buildCampImmunityPrompt,
  buildJuryVotePrompt,
  buildTribalVotePrompt,
  type CampSlotOutput,
  type JuryDecisionOutput,
  type TribalDecisionOutput,
} from './prompts';

export * from './cartridge';
export * from './prompts';

export const DEFAULT_FINALIST_COUNT = 2;
export const DEFAULT_JURY_SIZE = 5;
export const DEFAULT_MAX_ROUNDS = 25;

export interface ArenaAgent extends AgentSummary {
  bio: string;
  strategyStyle: string;
  catchphrase: string;
  portraitKey: string;
  eliminatedRound: number | null;
  initialTrustBias?: number;
}

export type ArenaSeasonStatus = 'running' | 'completed';

export interface ArenaState {
  seasonId: string;
  mode: 'A';
  cartridgeId: string;
  round: number;
  slot: ActionSlot;
  status: ArenaSeasonStatus;
  finalistCount: number;
  jurySize: number;
  immuneAgentId: string | null;
  agents: ArenaAgent[];
  notebooks: Record<string, AgentNotebook>;
  trustEdges: TrustEdge[];
  cards: LeverageCard[];
  events: EngineEvent[];
  winnerId: string | null;
  seed: number;
  voteRules: VoteRuleConfig;
  spentUsd: number;
  budgetUsd: number;
}

export interface CreateArenaSeasonOptions {
  seasonId?: string;
  cartridge?: ScenarioCartridge;
  cartridgeId?: string;
  seed?: number;
  finalistCount?: number;
  jurySize?: number;
  voteRules?: Partial<VoteRuleConfig>;
  budgetUsd?: number;
  nowIso?: string;
}

export interface StepArenaSlotOptions {
  router: LLMRouter;
  prng?: SeededPrng;
  cartridge?: ScenarioCartridge;
  forceMock?: boolean;
  nowIso?: string;
}

export interface ArenaStepResult {
  state: ArenaState;
  newEvents: EngineEvent[];
  usage: LLMUsageRecord[];
  summary: ModeStepSummary;
}

export interface ArenaRoundResult {
  state: ArenaState;
  newEvents: EngineEvent[];
  usage: LLMUsageRecord[];
  steps: ArenaStepResult[];
}

export interface ProviderUsageSummary {
  provider: ProviderId;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface TierUsageSummary {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ArenaUsageSummary {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  spentUsd: number;
  fallbackCalls: number;
  byProvider: Record<string, ProviderUsageSummary>;
  byTier: Record<TaskTier, TierUsageSummary>;
  maxNotebookTokens: number;
}

export interface RunArenaSeasonOptions extends CreateArenaSeasonOptions {
  router?: LLMRouter;
  prng?: SeededPrng;
  forceMock?: boolean;
  maxRounds?: number;
  initialState?: ArenaState;
}

export interface RunArenaSeasonResult {
  finalState: ArenaState;
  usageSummary: ArenaUsageSummary;
  usageRecords: LLMUsageRecord[];
}

// ---------------------------------------------------------------------------
// Internal deterministic helpers
// ---------------------------------------------------------------------------

function resolveCartridge(options?: {
  cartridge?: ScenarioCartridge;
  cartridgeId?: string;
}): ScenarioCartridge {
  if (options?.cartridge) {
    return options.cartridge;
  }
  if (options?.cartridgeId) {
    return loadArenaCartridge(options.cartridgeId);
  }
  return loadOutwitIslandCartridge();
}

function deriveStepPrng(
  state: Pick<ArenaState, 'seed' | 'seasonId' | 'round' | 'slot'>,
  salt: string,
  injected?: SeededPrng,
): SeededPrng {
  if (injected) {
    return injected;
  }
  const derived = hashStringToUint32(
    [
      String(state.seed),
      state.seasonId,
      String(state.round),
      String(state.slot),
      salt,
    ].join('\0'),
  );
  return createPrng(derived);
}

function toArenaAgent(member: CartridgeCastMember): ArenaAgent {
  return {
    id: member.id,
    name: member.name,
    archetype: member.archetype,
    bio: member.bio,
    strategyStyle: member.strategyStyle,
    catchphrase: member.catchphrase,
    portraitKey: member.portraitKey,
    personaSummary: `${member.bio} Strategy: ${member.strategyStyle}`,
    status: 'active',
    eliminatedRound: null,
    initialTrustBias: member.initialTrustBias,
  };
}

function buildInitialTrustEdges(
  cast: readonly CartridgeCastMember[],
  prng: SeededPrng,
): TrustEdge[] {
  const edges: TrustEdge[] = [];
  for (const from of cast) {
    for (const to of cast) {
      if (from.id === to.id) {
        continue;
      }
      const targetBias = (to.initialTrustBias ?? 0) * 0.6;
      const sourceBias = (from.initialTrustBias ?? 0) * 0.2;
      const jitter = prng.int(-8, 8);
      edges.push({
        fromAgentId: from.id,
        toAgentId: to.id,
        score: clampTrust(Math.round(targetBias + sourceBias + jitter)),
        updatedRound: 0,
      });
    }
  }
  return edges;
}

function buildInitialCards(
  cartridge: ScenarioCartridge,
  prng: SeededPrng,
): LeverageCard[] {
  const castIds = new Set(cartridge.cast.map((c) => c.id));
  return cartridge.leverageCards.map((def) => {
    const ownerAgentId =
      def.initialOwnerId && castIds.has(def.initialOwnerId)
        ? def.initialOwnerId
        : prng.pick(cartridge.cast).id;
    return {
      id: def.id,
      ownerAgentId,
      kind: def.kind,
      label: def.label,
      charges: def.charges,
      visibility: def.visibility,
      triggerWindow: def.triggerWindow,
      consumedAt: null,
    };
  });
}

function cloneNotebooks(
  notebooks: Readonly<Record<string, AgentNotebook>>,
): Record<string, AgentNotebook> {
  const copy: Record<string, AgentNotebook> = {};
  for (const [id, nb] of Object.entries(notebooks)) {
    copy[id] = compactNotebook(nb, NOTEBOOK_TOKEN_BUDGET);
  }
  return copy;
}

function computeMaxNotebookTokens(
  notebooks: Readonly<Record<string, AgentNotebook>>,
): number {
  let maxTokens = 0;
  for (const nb of Object.values(notebooks)) {
    const tokens = estimateNotebookTokens(nb);
    if (tokens > maxTokens) {
      maxTokens = tokens;
    }
  }
  return maxTokens;
}

export function summarizeArenaUsage(
  usageRecords: readonly LLMUsageRecord[],
  notebooks: Readonly<Record<string, AgentNotebook>>,
): ArenaUsageSummary {
  const byProvider: Record<string, ProviderUsageSummary> = {};
  const byTier: Record<TaskTier, TierUsageSummary> = {
    decision: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    scramble: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    narrative: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  };

  let inputTokens = 0;
  let outputTokens = 0;
  let spentUsd = 0;
  let fallbackCalls = 0;

  for (const rec of usageRecords) {
    inputTokens += rec.inputTokens;
    outputTokens += rec.outputTokens;
    spentUsd += rec.costUsd;
    if (rec.fallbackUsed) {
      fallbackCalls += 1;
    }

    const existingProv = byProvider[rec.provider] ?? {
      provider: rec.provider,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    };
    existingProv.calls += 1;
    existingProv.inputTokens += rec.inputTokens;
    existingProv.outputTokens += rec.outputTokens;
    existingProv.costUsd += rec.costUsd;
    byProvider[rec.provider] = existingProv;

    const tierEntry = byTier[rec.tier];
    tierEntry.calls += 1;
    tierEntry.inputTokens += rec.inputTokens;
    tierEntry.outputTokens += rec.outputTokens;
    tierEntry.costUsd += rec.costUsd;
  }

  return {
    calls: usageRecords.length,
    inputTokens,
    outputTokens,
    spentUsd,
    fallbackCalls,
    byProvider,
    byTier,
    maxNotebookTokens: computeMaxNotebookTokens(notebooks),
  };
}

// ---------------------------------------------------------------------------
// Deterministic Mode A Synthesizers (MockBrain / Graceful Fallback)
// ---------------------------------------------------------------------------

const CHALLENGE_TITLES = [
  'Tide-Line Endurance',
  'Ember Balance Beam',
  'Reef Knot Sprint',
  'Banyan Buoy Hold',
  'Volcanic Puzzle Relay',
  'Driftwood Tower Stand',
  'Moonlit Memory Totems',
  'Cove Rope Haul',
] as const;

const CAMP_MOODS = [
  'determined',
  'focused',
  'calculating',
  'relieved',
  'watchful',
] as const;

function synthesizeDeterministicCampBeat(params: {
  round: number;
  cartridge: ScenarioCartridge;
  activeAgents: readonly ArenaAgent[];
  prng: SeededPrng;
}): CampSlotOutput {
  const { round, cartridge, activeAgents, prng } = params;
  const dayZones = cartridge.zones.filter((z) => z.mood !== 'tension');
  const location =
    dayZones.length > 0 ? prng.pick(dayZones).label : 'Campfire';
  const challengeTitle = prng.pick(CHALLENGE_TITLES);
  const winner = prng.pick(activeAgents);

  const others = activeAgents.filter((a) => a.id !== winner.id);
  const runnerUp = others.length > 0 ? prng.pick(others) : winner;

  const challengeSummary = `${winner.name} outlasts ${runnerUp.id !== winner.id ? runnerUp.name : 'the field'} in "${challengeTitle}" to claim individual immunity for ${cartridge.flavor.roundLabel} ${round}.`;
  const campSummary = `Back at ${location}, castaways regroup after the challenge while everyone quietly recalculates tonight's vote without ${winner.name} on the table.`;

  const shouldEmitClue = activeAgents.length >= 4 && prng.next() < 0.35;
  const clueFinder = shouldEmitClue ? prng.pick(activeAgents) : null;
  const idolClue = clueFinder
    ? {
        finderId: clueFinder.id,
        location,
        clueText: `A weathered carving tucked near ${location} hints that hidden leverage may still tip tonight's ${cartridge.flavor.councilLabel}.`,
      }
    : null;

  const cutaways = [
    {
      agentId: winner.id,
      line: `Wearing this necklace takes the target off my back—now I can steer the vote on my own terms.`,
      mood: prng.pick(CAMP_MOODS),
    },
  ];
  if (runnerUp.id !== winner.id) {
    cutaways.push({
      agentId: runnerUp.id,
      line: `${winner.name} winning immunity scrambles every plan from yesterday, so I need fresh numbers before sundown.`,
      mood: prng.pick(CAMP_MOODS),
    });
  }

  return {
    challengeTitle,
    challengeSummary,
    campSummary,
    location,
    immuneAgentId: winner.id,
    idolClue,
    cutaways,
  };
}

function pickStrategicTarget(params: {
  voterId: string;
  validTargets: readonly string[];
  trustEdges: readonly TrustEdge[];
  prng: SeededPrng;
}): string {
  const { voterId, validTargets, trustEdges, prng } = params;
  let bestTarget = validTargets[0]!;
  let lowestScore = Number.POSITIVE_INFINITY;

  for (const targetId of validTargets) {
    const trust = getTrustScore(trustEdges, voterId, targetId, 0);
    const jitter = prng.int(-12, 12);
    const composite = trust + jitter;
    if (composite < lowestScore) {
      lowestScore = composite;
      bestTarget = targetId;
    }
  }
  return bestTarget;
}

function computeIncomingTrustHeat(
  activeIds: readonly string[],
  trustEdges: readonly TrustEdge[],
): Map<string, number> {
  const heat = new Map<string, number>();
  for (const targetId of activeIds) {
    let total = 0;
    let count = 0;
    for (const fromId of activeIds) {
      if (fromId === targetId) continue;
      total += getTrustScore(trustEdges, fromId, targetId, 0);
      count += 1;
    }
    heat.set(targetId, count > 0 ? total / count : 0);
  }
  return heat;
}

function synthesizeDeterministicTribalDecision(params: {
  state: ArenaState;
  activeAgents: readonly ArenaAgent[];
  eligibleVoterIds: readonly string[];
  eligibleTargetIds: readonly string[];
  immuneAgentIds: readonly string[];
  isRevote: boolean;
  prng: SeededPrng;
}): TribalDecisionOutput {
  const {
    state,
    activeAgents,
    eligibleVoterIds,
    eligibleTargetIds,
    immuneAgentIds,
    isRevote,
    prng,
  } = params;

  const immuneSet = new Set(immuneAgentIds);
  const nameById = new Map(state.agents.map((a) => [a.id, a.name]));
  const activeIds = activeAgents.map((a) => a.id);
  const activeSet = new Set(activeIds);

  const playedCards: TribalDecisionOutput['playedCards'] = [];
  const extraVoteActors = new Set<string>();
  const blockedTargets = new Set<string>();

  if (!isRevote) {
    const incomingHeat = computeIncomingTrustHeat(activeIds, state.trustEdges);
    const sortedByThreat = [...activeIds]
      .filter((id) => !immuneSet.has(id))
      .sort((a, b) => (incomingHeat.get(a) ?? 0) - (incomingHeat.get(b) ?? 0));
    const hotSeats = new Set(sortedByThreat.slice(0, 2));

    for (const card of state.cards) {
      if (
        !activeSet.has(card.ownerAgentId) ||
        !canPlayCard(card, card.ownerAgentId, TRIBAL_VOTE_TRIGGER_WINDOW)
      ) {
        continue;
      }

      if (card.kind === 'idol' || card.kind === 'immunity') {
        if (immuneSet.has(card.ownerAgentId)) {
          continue;
        }
        const inDanger = hotSeats.has(card.ownerAgentId);
        const lateGame = activeAgents.length <= state.finalistCount + 2;
        const triggerChance = lateGame ? 0.7 : inDanger ? 0.45 : 0.1;
        if (prng.next() < triggerChance) {
          playedCards.push({
            cardId: card.id,
            actorId: card.ownerAgentId,
            targetId: card.ownerAgentId,
            note: `${nameById.get(card.ownerAgentId) ?? card.ownerAgentId} stands and plays ${card.label}!`,
          });
        }
      } else if (card.kind === 'extra_vote') {
        if (
          eligibleVoterIds.includes(card.ownerAgentId) &&
          activeAgents.length <= 6 &&
          prng.next() < 0.45
        ) {
          playedCards.push({
            cardId: card.id,
            actorId: card.ownerAgentId,
            note: `${nameById.get(card.ownerAgentId) ?? card.ownerAgentId} activates ${card.label} for a second ballot.`,
          });
          extraVoteActors.add(card.ownerAgentId);
        }
      } else if (card.kind === 'block_vote') {
        const blockCandidates = eligibleVoterIds.filter(
          (id) => id !== card.ownerAgentId && !blockedTargets.has(id),
        );
        if (
          blockCandidates.length > 0 &&
          activeAgents.length <= 7 &&
          prng.next() < 0.45
        ) {
          const blockTarget = pickStrategicTarget({
            voterId: card.ownerAgentId,
            validTargets: blockCandidates,
            trustEdges: state.trustEdges,
            prng,
          });
          blockedTargets.add(blockTarget);
          playedCards.push({
            cardId: card.id,
            actorId: card.ownerAgentId,
            targetId: blockTarget,
            note: `${nameById.get(card.ownerAgentId) ?? card.ownerAgentId} plays ${card.label} to block ${nameById.get(blockTarget) ?? blockTarget}'s vote.`,
          });
        }
      }
    }
  }

  const ballots: TribalDecisionOutput['ballots'] = [];
  for (const voterId of eligibleVoterIds) {
    const validTargets = eligibleTargetIds.filter(
      (targetId) =>
        !immuneSet.has(targetId) &&
        (state.voteRules.allowSelfVote || targetId !== voterId),
    );
    if (validTargets.length === 0) {
      continue;
    }

    const chosenTarget = pickStrategicTarget({
      voterId,
      validTargets,
      trustEdges: state.trustEdges,
      prng,
    });
    ballots.push({
      voterId,
      targetId: chosenTarget,
      rationale: `Lowest trust among vulnerable targets (${nameById.get(chosenTarget) ?? chosenTarget}).`,
    });

    if (extraVoteActors.has(voterId)) {
      ballots.push({
        voterId,
        targetId: chosenTarget,
        isExtraVote: true,
        rationale: `Extra vote doubling down on ${nameById.get(chosenTarget) ?? chosenTarget}.`,
      });
    }
  }

  const cutawaySpeaker =
    activeAgents.length > 0 ? prng.pick(activeAgents) : null;
  const cutaways = cutawaySpeaker
    ? [
        {
          agentId: cutawaySpeaker.id,
          line: isRevote
            ? 'A tie changes everything—one flipped ballot decides who walks out tonight.'
            : 'Torches are lit and every whisper at camp comes down to this parchment.',
          mood: isRevote ? 'tense' : 'calculating',
        },
      ]
    : [];

  return {
    councilSummary: isRevote
      ? 'With the tribe deadlocked, eligible castaways step up to cast their revote ballots.'
      : 'Castaways gather around the firepit and cast their ballots into the urn.',
    playedCards,
    ballots,
    cutaways,
  };
}

function synthesizeDeterministicJuryDecision(params: {
  state: ArenaState;
  jurorIds: readonly string[];
  finalistIds: readonly string[];
  prng: SeededPrng;
}): JuryDecisionOutput {
  const { state, jurorIds, finalistIds, prng } = params;
  const nameById = new Map(state.agents.map((a) => [a.id, a.name]));

  const ballots = jurorIds.map((jurorId) => {
    let bestFinalist = finalistIds[0]!;
    let highestScore = Number.NEGATIVE_INFINITY;
    for (const finalistId of finalistIds) {
      const trust = getTrustScore(state.trustEdges, jurorId, finalistId, 0);
      const score = trust + prng.int(-8, 8);
      if (score > highestScore) {
        highestScore = score;
        bestFinalist = finalistId;
      }
    }
    const finalistName = nameById.get(bestFinalist) ?? bestFinalist;
    return {
      jurorId,
      finalistId: bestFinalist,
      speech: `${finalistName} earned my respect by navigating the chaos and still keeping my trust.`,
    };
  });

  return {
    finaleSummary:
      'The jury casts their final votes to crown the winner of the season.',
    ballots,
  };
}

// ---------------------------------------------------------------------------
// Public Mode A Runner API
// ---------------------------------------------------------------------------

/**
 * Initializes a brand-new Mode A ("Arena") season state in memory.
 * Pure & deterministic for a given `seed` (safe for tests and SQLite persistence).
 */
export function createArenaSeason(
  options: CreateArenaSeasonOptions = {},
): ArenaState {
  const cartridge = resolveCartridge(options);
  const seed = options.seed ?? 42;
  const seasonId = options.seasonId ?? `arena-${cartridge.id}-${seed}`;
  const prng = createPrng(
    hashStringToUint32(`${seed}\0${seasonId}\0arena-init`),
  );

  const maxFinalists = Math.max(2, cartridge.cast.length - 1);
  const finalistCount = Math.min(
    maxFinalists,
    Math.max(2, Math.floor(options.finalistCount ?? DEFAULT_FINALIST_COUNT)),
  );
  const maxPossibleJurors = Math.max(1, cartridge.cast.length - finalistCount);
  const jurySize = Math.min(
    maxPossibleJurors,
    Math.max(1, Math.floor(options.jurySize ?? DEFAULT_JURY_SIZE)),
  );

  const voteRules: VoteRuleConfig = {
    ...cartridge.voteRules,
    ...(options.voteRules ?? {}),
  };

  const agents = cartridge.cast.map(toArenaAgent);
  const notebooks: Record<string, AgentNotebook> = {};
  for (const agent of agents) {
    notebooks[agent.id] = compactNotebook(
      createEmptyNotebook(`Outlast the tribe and win ${cartridge.title}.`),
      NOTEBOOK_TOKEN_BUDGET,
    );
  }

  const trustEdges = buildInitialTrustEdges(cartridge.cast, prng);
  const cards = buildInitialCards(cartridge, prng);

  const openingEvent: EngineEvent = {
    round: 1,
    slot: 1,
    kind: 'system',
    zone: 'public',
    actorId: null,
    audienceIds: [PUBLIC_AUDIENCE],
    payload: {
      title: cartridge.title,
      subtitle: cartridge.subtitle,
      summary: cartridge.flavor.hostIntro,
      setting: cartridge.flavor.setting,
      castCount: agents.length,
      finalistCount,
      seed,
    },
    ...(options.nowIso ? { createdAt: options.nowIso } : {}),
  };

  return {
    seasonId,
    mode: 'A',
    cartridgeId: cartridge.id,
    round: 1,
    slot: 1,
    status: 'running',
    finalistCount,
    jurySize,
    immuneAgentId: null,
    agents,
    notebooks,
    trustEdges,
    cards,
    events: [openingEvent],
    winnerId: null,
    seed,
    voteRules,
    spentUsd: 0,
    budgetUsd: options.budgetUsd ?? DEFAULT_SEASON_BUDGET_USD,
  };
}

function buildStepSummary(
  state: ArenaState,
  executedRound: number,
  executedSlot: ActionSlot,
  cartridge: ScenarioCartridge,
): ModeStepSummary {
  return {
    seasonId: state.seasonId,
    round: executedRound,
    slot: executedSlot,
    slotLabel: cartridge.slotLabels[executedSlot - 1] ?? `Slot ${executedSlot}`,
    completed: state.status === 'completed',
    winnerId: state.winnerId,
  };
}

/**
 * Advances a Mode A season by **exactly one slot** (`1 -> 2 -> 3 -> next round`).
 * Pure & immutable: returns a fresh `ArenaState`, the delta `newEvents`, and `usage`.
 */
export async function stepArenaSlot(
  state: ArenaState,
  options: StepArenaSlotOptions,
): Promise<ArenaStepResult> {
  const cartridge = resolveCartridge({
    cartridge: options.cartridge,
    cartridgeId: state.cartridgeId,
  });

  if (state.status === 'completed') {
    return {
      state,
      newEvents: [],
      usage: [],
      summary: buildStepSummary(state, state.round, state.slot, cartridge),
    };
  }

  const executedRound = state.round;
  const executedSlot = state.slot;
  const activeAgents = state.agents.filter((a) => a.status === 'active');
  const activeIds = new Set(activeAgents.map((a) => a.id));
  const nameById = new Map(state.agents.map((a) => [a.id, a.name]));

  // -------------------------------------------------------------------------
  // SLOT 1: Camp & Immunity
  // -------------------------------------------------------------------------
  if (executedSlot === 1) {
    const prng = deriveStepPrng(state, 'slot-1-camp', options.prng);
    const { systemPrompt, userPrompt } = buildCampImmunityPrompt({
      round: executedRound,
      cartridge,
      agents: state.agents,
      events: state.events,
      cards: state.cards,
    });

    const llmRes = await options.router.complete<CampSlotOutput>({
      seasonId: state.seasonId,
      round: executedRound,
      slot: 1,
      tier: 'narrative',
      systemPrompt,
      userPrompt,
      schema: CampSlotOutputSchema,
      maxTokens: 900,
      temperature: 0.75,
      seed: state.seed,
      forceMock: options.forceMock,
      seasonBudgetUsd: state.budgetUsd,
      seasonSpentUsd: state.spentUsd,
    });

    const rawData = llmRes.data;
    const validFromLlm =
      rawData !== undefined && activeIds.has(rawData.immuneAgentId);
    const campData: CampSlotOutput = validFromLlm
      ? rawData
      : synthesizeDeterministicCampBeat({
          round: executedRound,
          cartridge,
          activeAgents,
          prng,
        });

    const immuneAgentId = activeIds.has(campData.immuneAgentId)
      ? campData.immuneAgentId
      : prng.pick(activeAgents).id;
    const immuneAgentName = nameById.get(immuneAgentId) ?? immuneAgentId;

    const newEvents: EngineEvent[] = [
      {
        round: executedRound,
        slot: 1,
        kind: 'narrative',
        zone: 'public',
        actorId: immuneAgentId,
        audienceIds: [PUBLIC_AUDIENCE],
        payload: {
          challengeTitle: campData.challengeTitle.trim(),
          challengeSummary: campData.challengeSummary.trim(),
          campSummary: campData.campSummary.trim(),
          summary: `${campData.challengeSummary.trim()} ${campData.campSummary.trim()}`,
          location: campData.location?.trim() || null,
          immuneAgentId,
          immuneAgentName,
        },
        ...(options.nowIso ? { createdAt: options.nowIso } : {}),
      },
    ];

    const updatedNotebooks = cloneNotebooks(state.notebooks);

    // Optional secret idol clue discovery (strictly zone-isolated to finder + spectator)
    if (campData.idolClue && activeIds.has(campData.idolClue.finderId)) {
      const finderId = campData.idolClue.finderId;
      const clueAudience = [
        ...normalizeAudience('secret', finderId, []),
        SPECTATOR_AUDIENCE,
      ];
      newEvents.push({
        round: executedRound,
        slot: 1,
        kind: 'card',
        zone: 'secret',
        actorId: finderId,
        audienceIds: clueAudience,
        payload: {
          action: 'clue_found',
          location: campData.idolClue.location.trim(),
          clueText: campData.idolClue.clueText.trim(),
          summary: `${nameById.get(finderId) ?? finderId} discovers a secret clue at ${campData.idolClue.location.trim()}.`,
        },
        ...(options.nowIso ? { createdAt: options.nowIso } : {}),
      });

      const merged = mergeNotebookDelta(
        updatedNotebooks[finderId] ?? createEmptyNotebook(),
        {
          addRecentFacts: [
            `R${executedRound}: Found secret clue at ${campData.idolClue.location.trim()}.`,
          ],
        },
        NOTEBOOK_TOKEN_BUDGET,
      );
      updatedNotebooks[finderId] = merged.notebook;
    }

    // Secret cutaway quotes (strictly isolated to speaker + spectator)
    for (const cutaway of campData.cutaways) {
      if (!activeIds.has(cutaway.agentId)) {
        continue;
      }
      const line = cutaway.line.trim();
      if (line.length === 0) {
        continue;
      }
      const audienceIds = [
        ...normalizeAudience('secret', cutaway.agentId, []),
        SPECTATOR_AUDIENCE,
      ];
      newEvents.push({
        round: executedRound,
        slot: 1,
        kind: 'cutaway',
        zone: 'secret',
        actorId: cutaway.agentId,
        audienceIds,
        payload: {
          line,
          mood: cutaway.mood?.trim() || null,
        },
        ...(options.nowIso ? { createdAt: options.nowIso } : {}),
      });
    }

    const nextState: ArenaState = {
      ...state,
      slot: 2,
      immuneAgentId,
      notebooks: updatedNotebooks,
      events: [...state.events, ...newEvents],
      spentUsd: state.spentUsd + llmRes.usage.costUsd,
    };

    return {
      state: nextState,
      newEvents,
      usage: [llmRes.usage],
      summary: buildStepSummary(nextState, executedRound, 1, cartridge),
    };
  }

  // -------------------------------------------------------------------------
  // SLOT 2: Off-Screen Scramble (Single Batched Call)
  // -------------------------------------------------------------------------
  if (executedSlot === 2) {
    const immuneLine = state.immuneAgentId
      ? `${nameById.get(state.immuneAgentId) ?? state.immuneAgentId} (${state.immuneAgentId}) wears the Immunity Necklace and cannot be voted out tonight.`
      : 'No player holds individual immunity tonight.';
    const scenarioPremise = `${cartridge.title} (${cartridge.flavor.setting}). ${immuneLine} ${cartridge.flavor.councilLabel} happens next slot.`;
    const locations = cartridge.zones.map((z) => z.label);

    const scrambleResult = await runOffScreenScramble({
      seasonId: state.seasonId,
      round: executedRound,
      slot: 2,
      agents: state.agents,
      events: state.events,
      cards: state.cards,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      router: options.router,
      seed: state.seed,
      locations,
      scenarioPremise,
      forceMock: options.forceMock,
      seasonBudgetUsd: state.budgetUsd,
      seasonSpentUsd: state.spentUsd,
      nowIso: options.nowIso,
    });

    const newEvents = options.nowIso
      ? scrambleResult.events.map((ev) => ({
          ...ev,
          createdAt: ev.createdAt ?? options.nowIso,
        }))
      : scrambleResult.events;

    const nextState: ArenaState = {
      ...state,
      slot: 3,
      trustEdges: scrambleResult.updatedTrustEdges,
      notebooks: scrambleResult.updatedNotebooks,
      cards: scrambleResult.updatedCards,
      events: [...state.events, ...newEvents],
      spentUsd: state.spentUsd + scrambleResult.llmResponse.usage.costUsd,
    };

    return {
      state: nextState,
      newEvents,
      usage: [scrambleResult.llmResponse.usage],
      summary: buildStepSummary(nextState, executedRound, 2, cartridge),
    };
  }

  // -------------------------------------------------------------------------
  // SLOT 3: Finale Jury Vote (when remaining active players <= finalistCount)
  // -------------------------------------------------------------------------
  if (activeAgents.length <= state.finalistCount) {
    const prng = deriveStepPrng(state, 'slot-3-finale', options.prng);
    const finalistIds = activeAgents.map((a) => a.id);
    const finalistSet = new Set(finalistIds);

    const juryMembers = state.agents.filter((a) => a.status === 'jury');
    const fallbackOut = state.agents.filter((a) => a.status !== 'active');
    const effectiveJurors =
      juryMembers.length > 0 ? juryMembers : fallbackOut;

    const usageRecords: LLMUsageRecord[] = [];
    const newEvents: EngineEvent[] = [];

    let winnerId: string;
    let tally: Record<string, number> = {};
    let voteOrder: Array<{ voterId: string; targetId: string; nullified: boolean }> =
      [];
    let wasTieBreak = false;
    const speeches: Array<{ jurorId: string; finalistId: string; speech: string }> =
      [];

    if (effectiveJurors.length === 0 || finalistIds.length <= 1) {
      winnerId = finalistIds[0] ?? state.agents[0]!.id;
    } else {
      const jurorIds = effectiveJurors.map((j) => j.id);
      const { systemPrompt, userPrompt } = buildJuryVotePrompt({
        round: executedRound,
        cartridge,
        agents: state.agents,
        events: state.events,
        cards: state.cards,
        trustEdges: state.trustEdges,
        notebooks: state.notebooks,
        jurorIds,
        finalistIds,
      });

      const llmRes = await options.router.complete<JuryDecisionOutput>({
        seasonId: state.seasonId,
        round: executedRound,
        slot: 3,
        tier: 'decision',
        systemPrompt,
        userPrompt,
        schema: JuryDecisionOutputSchema,
        maxTokens: 900,
        temperature: 0.5,
        seed: state.seed,
        forceMock: options.forceMock,
        seasonBudgetUsd: state.budgetUsd,
        seasonSpentUsd: state.spentUsd,
      });
      usageRecords.push(llmRes.usage);

      const deterministicFallback = synthesizeDeterministicJuryDecision({
        state,
        jurorIds,
        finalistIds,
        prng,
      });
      const fallbackByJuror = new Map(
        deterministicFallback.ballots.map((b) => [b.jurorId, b]),
      );

      const rawBallots = llmRes.data?.ballots ?? [];
      const validByJuror = new Map<
        string,
        { jurorId: string; finalistId: string; speech?: string }
      >();
      for (const b of rawBallots) {
        if (
          jurorIds.includes(b.jurorId) &&
          finalistSet.has(b.finalistId) &&
          !validByJuror.has(b.jurorId)
        ) {
          validByJuror.set(b.jurorId, b);
        }
      }

      const finalBallots: Ballot[] = [];
      for (const jurorId of jurorIds) {
        const chosen = validByJuror.get(jurorId) ?? fallbackByJuror.get(jurorId)!;
        finalBallots.push({
          voterId: jurorId,
          targetId: chosen.finalistId,
        });
        speeches.push({
          jurorId,
          finalistId: chosen.finalistId,
          speech:
            chosen.speech?.trim() ||
            `${nameById.get(chosen.finalistId) ?? chosen.finalistId} played the winning game.`,
        });
      }

      const juryOutcome = resolveJuryVote({
        jurorIds,
        finalistIds,
        ballots: finalBallots,
        prng,
        revoteOnTie: false,
      });

      winnerId = juryOutcome.winnerId ?? prng.pick(finalistIds);
      tally = juryOutcome.tally;
      voteOrder = juryOutcome.voteOrder;
      wasTieBreak = juryOutcome.wasTieBreak;

      const winnerName = nameById.get(winnerId) ?? winnerId;
      newEvents.push({
        round: executedRound,
        slot: 3,
        kind: 'vote',
        zone: 'public',
        actorId: null,
        audienceIds: [PUBLIC_AUDIENCE],
        payload: {
          isFinale: true,
          finalistIds,
          jurorIds,
          tally,
          voteOrder,
          wasTieBreak,
          speeches,
          summary:
            llmRes.data?.finaleSummary?.trim() && validByJuror.size > 0
              ? llmRes.data.finaleSummary.trim()
              : `Final Jury Vote complete: ${winnerName} wins ${cartridge.title}!`,
        },
        ...(options.nowIso ? { createdAt: options.nowIso } : {}),
      });
    }

    const winnerName = nameById.get(winnerId) ?? winnerId;
    newEvents.push({
      round: executedRound,
      slot: 3,
      kind: 'system',
      zone: 'public',
      actorId: winnerId,
      audienceIds: [PUBLIC_AUDIENCE],
      payload: {
        isFinale: true,
        winnerId,
        winnerName,
        finalistIds,
        tally,
        summary: `${winnerName} is crowned the Sole Survivor of ${cartridge.title}!`,
      },
      ...(options.nowIso ? { createdAt: options.nowIso } : {}),
    });

    const addedSpend = usageRecords.reduce((sum, u) => sum + u.costUsd, 0);
    const nextState: ArenaState = {
      ...state,
      status: 'completed',
      winnerId,
      immuneAgentId: null,
      events: [...state.events, ...newEvents],
      spentUsd: state.spentUsd + addedSpend,
    };

    return {
      state: nextState,
      newEvents,
      usage: usageRecords,
      summary: buildStepSummary(nextState, executedRound, 3, cartridge),
    };
  }

  // -------------------------------------------------------------------------
  // SLOT 3: Regular Tribal Council Vote (+ Card Plays + Tie Revote / Deadlock)
  // -------------------------------------------------------------------------
  const prng = deriveStepPrng(state, 'slot-3-tribal', options.prng);
  const eligibleVoterIds = activeAgents.map((a) => a.id);
  const eligibleTargetIds = activeAgents.map((a) => a.id);
  const immuneAgentIds =
    state.immuneAgentId && activeIds.has(state.immuneAgentId)
      ? [state.immuneAgentId]
      : [];
  const immuneSet = new Set(immuneAgentIds);

  const usageRecords: LLMUsageRecord[] = [];
  const newEvents: EngineEvent[] = [];
  let runningSpentUsd = state.spentUsd;

  const { systemPrompt, userPrompt } = buildTribalVotePrompt({
    round: executedRound,
    cartridge,
    agents: state.agents,
    events: state.events,
    cards: state.cards,
    trustEdges: state.trustEdges,
    notebooks: state.notebooks,
    voteRules: state.voteRules,
    immuneAgentId: immuneAgentIds[0] ?? null,
    eligibleVoterIds,
    eligibleTargetIds,
    isRevote: false,
  });

  const tribalLlmRes = await options.router.complete<TribalDecisionOutput>({
    seasonId: state.seasonId,
    round: executedRound,
    slot: 3,
    tier: 'decision',
    systemPrompt,
    userPrompt,
    schema: TribalDecisionOutputSchema,
    maxTokens: 1200,
    temperature: 0.5,
    seed: state.seed,
    forceMock: options.forceMock,
    seasonBudgetUsd: state.budgetUsd,
    seasonSpentUsd: runningSpentUsd,
  });
  usageRecords.push(tribalLlmRes.usage);
  runningSpentUsd += tribalLlmRes.usage.costUsd;

  const fallbackDecision = synthesizeDeterministicTribalDecision({
    state,
    activeAgents,
    eligibleVoterIds,
    eligibleTargetIds,
    immuneAgentIds,
    isRevote: false,
    prng,
  });

  const rawTribal = tribalLlmRes.data;
  const rawValidBallots = (rawTribal?.ballots ?? []).filter(
    (b) =>
      eligibleVoterIds.includes(b.voterId) &&
      eligibleTargetIds.includes(b.targetId) &&
      !immuneSet.has(b.targetId) &&
      (state.voteRules.allowSelfVote || b.voterId !== b.targetId),
  );
  const useLlmDecision = rawTribal !== undefined && rawValidBallots.length > 0;

  const effectivePlayedCards: PlayedVoteCard[] = (
    useLlmDecision ? rawTribal.playedCards : fallbackDecision.playedCards
  ).map((p) => ({
    cardId: p.cardId,
    actorId: p.actorId,
    targetId: p.targetId,
  }));

  const cardNoteById = new Map<string, string>();
  for (const p of useLlmDecision
    ? rawTribal.playedCards
    : fallbackDecision.playedCards) {
    if (p.note && p.note.trim().length > 0) {
      cardNoteById.set(p.cardId, p.note.trim());
    }
  }

  // Ensure every eligible voter has a valid normal ballot (backfilling missing voters deterministically)
  const effectiveBallots: Ballot[] = [];
  if (useLlmDecision) {
    const seenNormalVoters = new Set<string>();
    for (const b of rawValidBallots) {
      if (b.isExtraVote) {
        effectiveBallots.push({
          voterId: b.voterId,
          targetId: b.targetId,
          isExtraVote: true,
        });
      } else if (!seenNormalVoters.has(b.voterId)) {
        seenNormalVoters.add(b.voterId);
        effectiveBallots.push({
          voterId: b.voterId,
          targetId: b.targetId,
        });
      }
    }
    for (const fb of fallbackDecision.ballots) {
      if (!fb.isExtraVote && !seenNormalVoters.has(fb.voterId)) {
        seenNormalVoters.add(fb.voterId);
        effectiveBallots.push({
          voterId: fb.voterId,
          targetId: fb.targetId,
        });
      }
    }
  } else {
    for (const fb of fallbackDecision.ballots) {
      effectiveBallots.push({
        voterId: fb.voterId,
        targetId: fb.targetId,
        ...(fb.isExtraVote ? { isExtraVote: true } : {}),
      });
    }
  }

  const initialVoteInput: VoteRoundInput = {
    eligibleVoterIds,
    eligibleTargetIds,
    immuneAgentIds,
    ballots: effectiveBallots,
    playedCards: effectivePlayedCards,
    cards: state.cards,
    rules: state.voteRules,
    prng,
    isRevote: false,
    triggerWindow: TRIBAL_VOTE_TRIGGER_WINDOW,
  };

  const initialOutcome = resolveVoteRound(initialVoteInput);

  // Consume played cards and emit public `card` events before vote reveal
  const cardById = new Map(state.cards.map((c) => [c.id, c]));
  const playMetaByCardId = new Map(
    effectivePlayedCards.map((p) => [p.cardId, p]),
  );
  const consumedCounts = new Map<string, number>();

  for (const cardId of initialOutcome.consumedCardIds) {
    consumedCounts.set(cardId, (consumedCounts.get(cardId) ?? 0) + 1);
    const card = cardById.get(cardId);
    const playMeta = playMetaByCardId.get(cardId);
    if (card) {
      const actorName = nameById.get(card.ownerAgentId) ?? card.ownerAgentId;
      const targetId = playMeta?.targetId ?? card.ownerAgentId;
      const targetName = nameById.get(targetId) ?? targetId;
      const defaultNote =
        card.kind === 'block_vote'
          ? `${actorName} plays ${card.label} to block ${targetName}'s vote.`
          : card.kind === 'extra_vote'
            ? `${actorName} plays ${card.label} for an extra ballot.`
            : `${actorName} plays ${card.label} to protect ${targetName}!`;

      newEvents.push({
        round: executedRound,
        slot: 3,
        kind: 'card',
        zone: 'public',
        actorId: card.ownerAgentId,
        audienceIds: [PUBLIC_AUDIENCE],
        payload: {
          action: 'play_tribal_card',
          cardId: card.id,
          cardKind: card.kind,
          cardLabel: card.label,
          targetAgentId: targetId,
          summary: cardNoteById.get(card.id) ?? defaultNote,
        },
        ...(options.nowIso ? { createdAt: options.nowIso } : {}),
      });
    }
  }

  const updatedCards: LeverageCard[] = state.cards.map((card) => {
    let current = { ...card };
    const times = consumedCounts.get(card.id) ?? 0;
    for (let i = 0; i < times; i += 1) {
      if (current.consumedAt === null && current.charges > 0) {
        current = consumeCardCharge(current, options.nowIso);
      }
    }
    return current;
  });

  // Emit initial Tribal Council vote event (preserving voteOrder intact for sequential reveal)
  newEvents.push({
    round: executedRound,
    slot: 3,
    kind: 'vote',
    zone: 'public',
    actorId: null,
    audienceIds: [PUBLIC_AUDIENCE],
    payload: {
      isRevote: false,
      status: initialOutcome.status,
      tally: initialOutcome.tally,
      rawTally: initialOutcome.rawTally,
      nullifiedVotesFor: initialOutcome.nullifiedVotesFor,
      blockedVoterIds: initialOutcome.blockedVoterIds,
      extraVoteVoterIds: initialOutcome.extraVoteVoterIds,
      tiedIds: initialOutcome.tiedIds,
      consumedCardIds: initialOutcome.consumedCardIds,
      deadlockMethod: initialOutcome.deadlockMethod ?? null,
      voteOrder: initialOutcome.voteOrder,
      summary:
        (useLlmDecision ? rawTribal.councilSummary?.trim() : undefined) ||
        fallbackDecision.councilSummary ||
        `${cartridge.flavor.councilLabel} votes have been tallied.`,
    },
    ...(options.nowIso ? { createdAt: options.nowIso } : {}),
  });

  // Emit Slot 3 cutaways (strictly secret to actor + spectator)
  const effectiveCutaways = useLlmDecision
    ? rawTribal.cutaways
    : fallbackDecision.cutaways;
  for (const cutaway of effectiveCutaways) {
    if (!activeIds.has(cutaway.agentId)) {
      continue;
    }
    const line = cutaway.line.trim();
    if (line.length === 0) {
      continue;
    }
    newEvents.push({
      round: executedRound,
      slot: 3,
      kind: 'cutaway',
      zone: 'secret',
      actorId: cutaway.agentId,
      audienceIds: [
        ...normalizeAudience('secret', cutaway.agentId, []),
        SPECTATOR_AUDIENCE,
      ],
      payload: {
        line,
        mood: cutaway.mood?.trim() || null,
      },
      ...(options.nowIso ? { createdAt: options.nowIso } : {}),
    });
  }

  // Handle tie -> revote -> deadlock if required
  let finalOutcome = initialOutcome;
  if (initialOutcome.status === 'tie_revote') {
    const revoteSkeleton = getRevoteInput(
      initialVoteInput,
      initialOutcome,
      [],
      [],
    );

    const revotePrompt = buildTribalVotePrompt({
      round: executedRound,
      cartridge,
      agents: state.agents,
      events: [...state.events, ...newEvents],
      cards: updatedCards,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      voteRules: state.voteRules,
      immuneAgentId: immuneAgentIds[0] ?? null,
      eligibleVoterIds: revoteSkeleton.eligibleVoterIds,
      eligibleTargetIds: revoteSkeleton.eligibleTargetIds,
      isRevote: true,
      tiedIds: initialOutcome.tiedIds,
    });

    const revoteLlmRes = await options.router.complete<TribalDecisionOutput>({
      seasonId: state.seasonId,
      round: executedRound,
      slot: 3,
      tier: 'decision',
      systemPrompt: revotePrompt.systemPrompt,
      userPrompt: revotePrompt.userPrompt,
      schema: TribalDecisionOutputSchema,
      maxTokens: 900,
      temperature: 0.4,
      seed: state.seed + 1009,
      forceMock: options.forceMock,
      seasonBudgetUsd: state.budgetUsd,
      seasonSpentUsd: runningSpentUsd,
    });
    usageRecords.push(revoteLlmRes.usage);
    runningSpentUsd += revoteLlmRes.usage.costUsd;

    const revoteFallback = synthesizeDeterministicTribalDecision({
      state,
      activeAgents,
      eligibleVoterIds: revoteSkeleton.eligibleVoterIds,
      eligibleTargetIds: revoteSkeleton.eligibleTargetIds,
      immuneAgentIds,
      isRevote: true,
      prng,
    });

    const validRevoteTargets = new Set(revoteSkeleton.eligibleTargetIds);
    const rawRevoteBallots = (revoteLlmRes.data?.ballots ?? []).filter(
      (b) =>
        !b.isExtraVote &&
        revoteSkeleton.eligibleVoterIds.includes(b.voterId) &&
        validRevoteTargets.has(b.targetId) &&
        (state.voteRules.allowSelfVote || b.voterId !== b.targetId),
    );

    const revoteBallots: Ballot[] = [];
    const seenRevoters = new Set<string>();
    for (const b of rawRevoteBallots) {
      if (!seenRevoters.has(b.voterId)) {
        seenRevoters.add(b.voterId);
        revoteBallots.push({ voterId: b.voterId, targetId: b.targetId });
      }
    }
    for (const fb of revoteFallback.ballots) {
      if (!fb.isExtraVote && !seenRevoters.has(fb.voterId)) {
        seenRevoters.add(fb.voterId);
        revoteBallots.push({ voterId: fb.voterId, targetId: fb.targetId });
      }
    }

    const revoteInput = getRevoteInput(
      initialVoteInput,
      initialOutcome,
      revoteBallots,
      [],
    );
    finalOutcome = resolveVoteRound(revoteInput);

    newEvents.push({
      round: executedRound,
      slot: 3,
      kind: 'vote',
      zone: 'public',
      actorId: null,
      audienceIds: [PUBLIC_AUDIENCE],
      payload: {
        isRevote: true,
        status: finalOutcome.status,
        tally: finalOutcome.tally,
        rawTally: finalOutcome.rawTally,
        nullifiedVotesFor: finalOutcome.nullifiedVotesFor,
        blockedVoterIds: finalOutcome.blockedVoterIds,
        extraVoteVoterIds: finalOutcome.extraVoteVoterIds,
        tiedIds: finalOutcome.tiedIds,
        consumedCardIds: finalOutcome.consumedCardIds,
        deadlockMethod: finalOutcome.deadlockMethod ?? null,
        voteOrder: finalOutcome.voteOrder,
        summary:
          finalOutcome.status === 'deadlock_resolved'
            ? `Revote remained deadlocked — resolved via ${finalOutcome.deadlockMethod ?? state.voteRules.deadlock}.`
            : 'Tie revote tallied at Tribal Council.',
      },
      ...(options.nowIso ? { createdAt: options.nowIso } : {}),
    });
  }

  // Apply elimination (if any) and update agent status + bounded notebooks
  let updatedAgents: ArenaAgent[] = state.agents.map((a) => ({ ...a }));
  const updatedNotebooks = cloneNotebooks(state.notebooks);

  if (finalOutcome.eliminatedId !== null) {
    const eliminatedId = finalOutcome.eliminatedId;
    const eliminatedName = nameById.get(eliminatedId) ?? eliminatedId;
    const joinsJury =
      state.voteRules.juryVote &&
      activeAgents.length <= state.finalistCount + state.jurySize;
    const nextAgentStatus: AgentStatus = joinsJury ? 'jury' : 'eliminated';

    updatedAgents = updatedAgents.map((agent) =>
      agent.id === eliminatedId
        ? {
            ...agent,
            status: nextAgentStatus,
            eliminatedRound: executedRound,
          }
        : agent,
    );

    const method =
      finalOutcome.status === 'deadlock_resolved'
        ? (finalOutcome.deadlockMethod ?? state.voteRules.deadlock)
        : 'vote';

    newEvents.push({
      round: executedRound,
      slot: 3,
      kind: 'elimination',
      zone: 'public',
      actorId: eliminatedId,
      audienceIds: [PUBLIC_AUDIENCE],
      payload: {
        eliminatedId,
        eliminatedName,
        nextStatus: nextAgentStatus,
        round: executedRound,
        method,
        eliminationLine: cartridge.flavor.eliminationLine,
        summary: `${eliminatedName} is eliminated via ${method} and ${joinsJury ? 'joins the Jury' : 'leaves the island'}.`,
      },
      ...(options.nowIso ? { createdAt: options.nowIso } : {}),
    });

    // Record compact elimination fact in remaining active agents' O(1) notebooks
    for (const agent of updatedAgents) {
      if (agent.status === 'active') {
        const merged = mergeNotebookDelta(
          updatedNotebooks[agent.id] ?? createEmptyNotebook(),
          {
            addRecentFacts: [
              `R${executedRound}: ${eliminatedName} eliminated (${method}).`,
            ],
          },
          NOTEBOOK_TOKEN_BUDGET,
        );
        updatedNotebooks[agent.id] = merged.notebook;
      }
    }
  }

  const remainingActiveCount = updatedAgents.filter(
    (a) => a.status === 'active',
  ).length;
  const nextSlot: ActionSlot =
    remainingActiveCount <= state.finalistCount ? 3 : 1;

  const nextState: ArenaState = {
    ...state,
    round: executedRound + 1,
    slot: nextSlot,
    immuneAgentId: null,
    agents: updatedAgents,
    notebooks: updatedNotebooks,
    cards: updatedCards,
    events: [...state.events, ...newEvents],
    spentUsd: runningSpentUsd,
  };

  return {
    state: nextState,
    newEvents,
    usage: usageRecords,
    summary: buildStepSummary(nextState, executedRound, 3, cartridge),
  };
}

/**
 * Advances a Mode A season by up to 3 slots until the round increments or the season completes.
 */
export async function runArenaRound(
  state: ArenaState,
  options: StepArenaSlotOptions,
): Promise<ArenaRoundResult> {
  const startRound = state.round;
  let current = state;
  const allNewEvents: EngineEvent[] = [];
  const allUsage: LLMUsageRecord[] = [];
  const steps: ArenaStepResult[] = [];

  for (let i = 0; i < 3; i += 1) {
    if (current.status === 'completed' || current.round !== startRound) {
      break;
    }
    const stepRes = await stepArenaSlot(current, options);
    current = stepRes.state;
    allNewEvents.push(...stepRes.newEvents);
    allUsage.push(...stepRes.usage);
    steps.push(stepRes);
  }

  return {
    state: current,
    newEvents: allNewEvents,
    usage: allUsage,
    steps,
  };
}

/**
 * Runs a complete Mode A season from start (or `initialState`) until `status === 'completed'`
 * or the safety `maxRounds` guard is reached.
 */
export async function runArenaSeason(
  options: RunArenaSeasonOptions = {},
): Promise<RunArenaSeasonResult> {
  const maxRounds = Math.max(
    1,
    Math.floor(options.maxRounds ?? DEFAULT_MAX_ROUNDS),
  );
  const cartridge = resolveCartridge({
    cartridge: options.cartridge,
    cartridgeId: options.cartridgeId ?? options.initialState?.cartridgeId,
  });

  const router =
    options.router ??
    createLLMRouter({
      adapters: [createMockBrain()],
      seasonBudgetUsd: options.budgetUsd ?? DEFAULT_SEASON_BUDGET_USD,
    });

  let state = options.initialState ?? createArenaSeason({ ...options, cartridge });
  const usageRecords: LLMUsageRecord[] = [];
  const maxSteps = maxRounds * 3 + 3;

  let stepsExecuted = 0;
  while (
    state.status !== 'completed' &&
    state.round <= maxRounds &&
    stepsExecuted < maxSteps
  ) {
    const stepRes = await stepArenaSlot(state, {
      router,
      prng: options.prng,
      cartridge,
      forceMock: options.forceMock,
      nowIso: options.nowIso,
    });
    state = stepRes.state;
    usageRecords.push(...stepRes.usage);
    stepsExecuted += 1;
  }

  return {
    finalState: state,
    usageSummary: summarizeArenaUsage(usageRecords, state.notebooks),
    usageRecords,
  };
}
