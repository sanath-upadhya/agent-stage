import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { getDb } from '@/db/client';
import {
  createAgentsRepository,
  createCardsRepository,
  createEventsRepository,
  createNotebooksRepository,
  createSeasonsRepository,
  createTrustRepository,
  createUsageRepository,
  type EventRow,
  type SeasonMode,
  type SeasonRow,
  type SeasonStatus,
} from '@/db/repositories';
import {
  NOTEBOOK_TOKEN_BUDGET,
  compactNotebook,
  createEmptyNotebook,
  estimateNotebookTokens,
} from '@/engine/memory';
import {
  AgentNotebookSchema,
  PUBLIC_AUDIENCE,
  VoteRuleConfigSchema,
  type ActionSlot,
  type AgentNotebook,
  type EngineEvent,
  type LeverageCard,
  type TrustEdge,
  type VisibilityZone,
} from '@/engine/types';
import { filterEventsForSpectator } from '@/engine/zones';
import {
  createDefaultLLMRouter,
  type LLMRouter,
  type ProviderCircuitStatus,
} from '@/llm';
import {
  DEFAULT_FINALIST_COUNT,
  DEFAULT_JURY_SIZE,
  createArenaSeason,
  loadArenaCartridge,
  stepArenaSlot,
  type ArenaAgent,
  type ArenaState,
} from '@/modes/arena';
import type { ModeStepSummary } from '@/modes/types';

// ---------------------------------------------------------------------------
// Typed errors
// ---------------------------------------------------------------------------

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export class ValidationError extends HttpError {
  constructor(message: string) {
    super(400, 'validation_error', message);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends HttpError {
  constructor(message: string) {
    super(404, 'not_found', message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends HttpError {
  constructor(message: string) {
    super(409, 'conflict', message);
    this.name = 'ConflictError';
  }
}

// ---------------------------------------------------------------------------
// Public DTOs & Stream Events
// ---------------------------------------------------------------------------

export interface SeasonSummaryDto {
  id: string;
  mode: SeasonMode;
  cartridgeId: string;
  status: SeasonStatus;
  round: number;
  slot: ActionSlot;
  seed: number;
  spentUsd: number;
  budgetUsd: number;
  winnerId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentDto {
  id: string;
  name: string;
  archetype: string;
  bio: string;
  strategyStyle: string;
  catchphrase: string;
  personaSummary: string;
  status: 'active' | 'eliminated' | 'jury';
  eliminatedRound: number | null;
  portraitKey: string;
}

export interface NotebookDto {
  agentId: string;
  summary: AgentNotebook;
  tokenEstimate: number;
  updatedRound: number;
}

export interface UsageBreakdownDto {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface UsageSummaryDto {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  globalSpendUsd: number;
  fallbackCalls?: number;
  byProvider?: Record<string, UsageBreakdownDto>;
  byTier?: Record<'decision' | 'scramble' | 'narrative', UsageBreakdownDto>;
}

export interface RouterStatusDto {
  providers: ProviderCircuitStatus[];
}

export interface SeasonSnapshotDto {
  season: SeasonSummaryDto;
  immuneAgentId: string | null;
  agents: AgentDto[];
  notebooks: Record<string, NotebookDto>;
  trustEdges: TrustEdge[];
  cards: LeverageCard[];
  events: EngineEvent[];
  usageSummary: UsageSummaryDto;
  routerStatus: RouterStatusDto;
}

export interface CreateSeasonInput {
  mode?: 'A';
  cartridgeId?: string;
  seed?: number;
  budgetUsd?: number;
  forceMock?: boolean;
}

export interface UpdateSeasonPatch {
  budgetUsd?: number;
  status?: 'paused' | 'running';
}

export interface StepSeasonOptions {
  forceMock?: boolean;
  count?: 1 | 3;
}

export interface StepSeasonResult {
  snapshot: SeasonSnapshotDto;
  newEvents: EngineEvent[];
  steps: ModeStepSummary[];
}

export type SeasonStreamEvent =
  | {
      type: 'snapshot';
      season: SeasonSummaryDto;
      snapshot: SeasonSnapshotDto;
    }
  | {
      type: 'step';
      season: SeasonSummaryDto;
      events: EngineEvent[];
      summary: ModeStepSummary;
    }
  | {
      type: 'status';
      season: SeasonSummaryDto;
    };

export type SeasonStreamListener = (event: SeasonStreamEvent) => void;

// ---------------------------------------------------------------------------
// Global singletons (safe across Next.js dev reloads)
// ---------------------------------------------------------------------------

const globalForServer = globalThis as typeof globalThis & {
  __agentStageActiveSteps?: Set<string>;
  __agentStageSubscribers?: Map<string, Set<SeasonStreamListener>>;
  __agentStageLlmRouter?: LLMRouter;
};

function getActiveSteps(): Set<string> {
  if (!globalForServer.__agentStageActiveSteps) {
    globalForServer.__agentStageActiveSteps = new Set<string>();
  }
  return globalForServer.__agentStageActiveSteps;
}

function getSubscriberHub(): Map<string, Set<SeasonStreamListener>> {
  if (!globalForServer.__agentStageSubscribers) {
    globalForServer.__agentStageSubscribers = new Map();
  }
  return globalForServer.__agentStageSubscribers;
}

/**
 * Returns the process-wide LLM Router singleton wired to SQLite usage metering.
 * Reads/writes via `getDb()` dynamically so isolated test DB swaps work seamlessly.
 */
export function getLLMRouter(): LLMRouter {
  if (!globalForServer.__agentStageLlmRouter) {
    globalForServer.__agentStageLlmRouter = createDefaultLLMRouter({
      getSpendSnapshot(seasonId: string) {
        const db = getDb();
        const seasonsRepo = createSeasonsRepository(db);
        const usageRepo = createUsageRepository(db);
        const season = seasonsRepo.getById(seasonId);
        return {
          seasonSpentUsd: season?.spent_usd ?? 0,
          globalSpentUsd: usageRepo.getGlobalSpend(),
        };
      },
      onUsage(usage) {
        const db = getDb();
        const usageRepo = createUsageRepository(db);
        const seasonsRepo = createSeasonsRepository(db);
        usageRepo.record({
          season_id: usage.seasonId,
          round: usage.round,
          slot: usage.slot,
          tier: usage.tier,
          provider: usage.provider,
          model: usage.model,
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          cost_usd: usage.costUsd,
          latency_ms: usage.latencyMs,
          fallback_used: usage.fallbackUsed,
        });
        if (usage.costUsd > 0) {
          seasonsRepo.addSpend(usage.seasonId, usage.costUsd);
        }
      },
    });
  }
  return globalForServer.__agentStageLlmRouter;
}

/**
 * Subscribes a listener to live SSE updates for a season.
 * Returns an unsubscribe callback.
 */
export function subscribeToSeason(
  seasonId: string,
  listener: SeasonStreamListener,
): () => void {
  const hub = getSubscriberHub();
  let listeners = hub.get(seasonId);
  if (!listeners) {
    listeners = new Set();
    hub.set(seasonId, listeners);
  }
  listeners.add(listener);

  return () => {
    const current = hub.get(seasonId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      hub.delete(seasonId);
    }
  };
}

function broadcast(seasonId: string, event: SeasonStreamEvent): void {
  const listeners = getSubscriberHub().get(seasonId);
  if (!listeners || listeners.size === 0) {
    return;
  }
  for (const listener of Array.from(listeners)) {
    try {
      listener(event);
    } catch {
      // Never allow a broken SSE subscriber to disrupt simulation persistence.
    }
  }
}

// ---------------------------------------------------------------------------
// ID Namespacing & Mapping Helpers
// ---------------------------------------------------------------------------

function toDbAgentId(seasonId: string, agentId: string): string {
  return `${seasonId}:${agentId}`;
}

function fromDbAgentId(seasonId: string, dbAgentId: string): string {
  const prefix = `${seasonId}:`;
  return dbAgentId.startsWith(prefix)
    ? dbAgentId.slice(prefix.length)
    : dbAgentId;
}

function toDbCardId(seasonId: string, cardId: string): string {
  return `${seasonId}:${cardId}`;
}

function fromDbCardId(seasonId: string, dbCardId: string): string {
  const prefix = `${seasonId}:`;
  return dbCardId.startsWith(prefix)
    ? dbCardId.slice(prefix.length)
    : dbCardId;
}

function toActionSlot(value: number): ActionSlot {
  if (value === 2) return 2;
  if (value === 3) return 3;
  return 1;
}

function mapSeasonRow(row: SeasonRow): SeasonSummaryDto {
  return {
    id: row.id,
    mode: row.mode,
    cartridgeId: row.cartridge_id,
    status: row.status,
    round: row.round,
    slot: toActionSlot(row.slot),
    seed: row.seed,
    spentUsd: row.spent_usd,
    budgetUsd: row.budget_usd,
    winnerId: row.winner_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapEventRow(row: EventRow): EngineEvent {
  const audience = safeParseJson<string[]>(row.audience_json, [PUBLIC_AUDIENCE]);
  const payload = safeParseJson<Record<string, unknown>>(row.payload_json, {});
  return {
    seq: row.seq,
    round: row.round,
    slot: toActionSlot(row.slot),
    kind: row.kind,
    zone: row.zone,
    actorId: row.actor_id,
    audienceIds: Array.isArray(audience) ? audience : [PUBLIC_AUDIENCE],
    payload:
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : {},
    createdAt: row.created_at,
  };
}

interface StoredPersona {
  bio?: string;
  strategyStyle?: string;
  catchphrase?: string;
  personaSummary?: string;
  initialTrustBias?: number;
}

function deriveImmuneAgentId(
  round: number,
  slot: ActionSlot,
  events: readonly EngineEvent[],
): string | null {
  if (slot === 1) {
    return null;
  }
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i]!;
    if (
      ev.round === round &&
      ev.slot === 1 &&
      ev.kind === 'narrative' &&
      typeof ev.payload.immuneAgentId === 'string'
    ) {
      return ev.payload.immuneAgentId;
    }
  }
  return null;
}

function getRepos(db: Database.Database) {
  return {
    seasons: createSeasonsRepository(db),
    agents: createAgentsRepository(db),
    notebooks: createNotebooksRepository(db),
    trust: createTrustRepository(db),
    cards: createCardsRepository(db),
    events: createEventsRepository(db),
    usage: createUsageRepository(db),
  };
}

function buildArenaStateFromDb(
  db: Database.Database,
  seasonId: string,
): { seasonRow: SeasonRow; state: ArenaState } {
  const repos = getRepos(db);
  const seasonRow = repos.seasons.getById(seasonId);
  if (!seasonRow) {
    throw new NotFoundError(`Season "${seasonId}" not found.`);
  }

  const agentRows = repos.agents.getBySeason(seasonId);
  const agents: ArenaAgent[] = agentRows.map((row) => {
    const persona = safeParseJson<StoredPersona>(row.persona_json, {});
    return {
      id: fromDbAgentId(seasonId, row.id),
      name: row.name,
      archetype: row.archetype,
      bio: persona.bio ?? '',
      strategyStyle: persona.strategyStyle ?? '',
      catchphrase: persona.catchphrase ?? '',
      personaSummary: persona.personaSummary ?? persona.bio ?? '',
      portraitKey: row.portrait_key ?? fromDbAgentId(seasonId, row.id),
      status: row.status,
      eliminatedRound: row.eliminated_round,
      initialTrustBias: persona.initialTrustBias,
    };
  });

  const notebookRows = repos.notebooks.getBySeason(seasonId);
  const notebooks: Record<string, AgentNotebook> = {};
  for (const row of notebookRows) {
    const agentId = fromDbAgentId(seasonId, row.agent_id);
    const parsed = AgentNotebookSchema.safeParse(
      safeParseJson<unknown>(row.summary_json, null),
    );
    notebooks[agentId] = parsed.success
      ? parsed.data
      : createEmptyNotebook();
  }

  const trustRows = repos.trust.getMatrixForSeason(seasonId);
  const trustEdges: TrustEdge[] = trustRows.map((row) => ({
    fromAgentId: fromDbAgentId(seasonId, row.from_agent_id),
    toAgentId: fromDbAgentId(seasonId, row.to_agent_id),
    score: row.score,
    updatedRound: row.updated_round,
  }));

  const cardRows = repos.cards.getBySeason(seasonId);
  const cards: LeverageCard[] = cardRows.map((row) => ({
    id: fromDbCardId(seasonId, row.id),
    ownerAgentId: fromDbAgentId(seasonId, row.owner_agent_id),
    kind: row.kind,
    label: row.label,
    charges: row.charges,
    visibility: row.visibility,
    triggerWindow: row.trigger_window,
    consumedAt: row.consumed_at,
  }));

  const eventRows = repos.events.listBySeason(seasonId);
  const events = eventRows.map(mapEventRow);
  const slot = toActionSlot(seasonRow.slot);

  const voteRulesParsed = VoteRuleConfigSchema.safeParse(
    safeParseJson<unknown>(seasonRow.vote_rules_json, {}),
  );
  const voteRules = voteRulesParsed.success
    ? voteRulesParsed.data
    : VoteRuleConfigSchema.parse({});

  const castSize = Math.max(2, agents.length);
  const finalistCount = Math.min(
    Math.max(2, castSize - 1),
    DEFAULT_FINALIST_COUNT,
  );
  const jurySize = Math.min(
    Math.max(1, castSize - finalistCount),
    DEFAULT_JURY_SIZE,
  );

  const state: ArenaState = {
    seasonId,
    mode: 'A',
    cartridgeId: seasonRow.cartridge_id,
    round: seasonRow.round,
    slot,
    status: seasonRow.status === 'completed' ? 'completed' : 'running',
    finalistCount,
    jurySize,
    immuneAgentId: deriveImmuneAgentId(seasonRow.round, slot, events),
    agents,
    notebooks,
    trustEdges,
    cards,
    events,
    winnerId: seasonRow.winner_id,
    seed: seasonRow.seed,
    voteRules,
    spentUsd: seasonRow.spent_usd,
    budgetUsd: seasonRow.budget_usd,
  };

  return { seasonRow, state };
}

function buildSnapshotFromDb(
  db: Database.Database,
  seasonId: string,
): SeasonSnapshotDto {
  const repos = getRepos(db);
  const { seasonRow, state } = buildArenaStateFromDb(db, seasonId);
  const notebookRows = repos.notebooks.getBySeason(seasonId);

  const notebooks: Record<string, NotebookDto> = {};
  for (const row of notebookRows) {
    const agentId = fromDbAgentId(seasonId, row.agent_id);
    const parsed = AgentNotebookSchema.safeParse(
      safeParseJson<unknown>(row.summary_json, null),
    );
    const summary = parsed.success ? parsed.data : createEmptyNotebook();
    notebooks[agentId] = {
      agentId,
      summary,
      tokenEstimate: row.token_estimate,
      updatedRound: row.updated_round,
    };
  }

  const agents: AgentDto[] = state.agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    archetype: agent.archetype,
    bio: agent.bio,
    strategyStyle: agent.strategyStyle,
    catchphrase: agent.catchphrase,
    personaSummary: agent.personaSummary,
    status: agent.status,
    eliminatedRound: agent.eliminatedRound,
    portraitKey: agent.portraitKey,
  }));

  const seasonTotals = repos.usage.getTotalsBySeason(seasonId);
  const seasonUsageRows = repos.usage.listBySeason(seasonId);
  const globalSpendUsd = repos.usage.getGlobalSpend();

  const byProvider: Record<string, UsageBreakdownDto> = {};
  const byTier: Record<'decision' | 'scramble' | 'narrative', UsageBreakdownDto> = {
    decision: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    scramble: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    narrative: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  };
  let fallbackCalls = 0;

  for (const row of seasonUsageRows) {
    if (row.fallback_used) {
      fallbackCalls += 1;
    }
    const provBucket = byProvider[row.provider] ?? {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    };
    provBucket.calls += 1;
    provBucket.inputTokens += row.input_tokens;
    provBucket.outputTokens += row.output_tokens;
    provBucket.costUsd += row.cost_usd;
    byProvider[row.provider] = provBucket;

    const tierBucket = byTier[row.tier];
    if (tierBucket) {
      tierBucket.calls += 1;
      tierBucket.inputTokens += row.input_tokens;
      tierBucket.outputTokens += row.output_tokens;
      tierBucket.costUsd += row.cost_usd;
    }
  }

  return {
    season: mapSeasonRow(seasonRow),
    immuneAgentId: state.immuneAgentId,
    agents,
    notebooks,
    trustEdges: state.trustEdges,
    cards: state.cards,
    events: state.events,
    usageSummary: {
      calls: seasonTotals.calls,
      inputTokens: seasonTotals.input_tokens,
      outputTokens: seasonTotals.output_tokens,
      costUsd: seasonTotals.cost_usd,
      globalSpendUsd,
      fallbackCalls,
      byProvider,
      byTier,
    },
    routerStatus: {
      providers: getLLMRouter().getCircuitStatus(),
    },
  };
}

// ---------------------------------------------------------------------------
// Public Service Functions
// ---------------------------------------------------------------------------

export function listSeasons(): SeasonSummaryDto[] {
  const db = getDb();
  const seasonsRepo = createSeasonsRepository(db);
  return seasonsRepo.list().map(mapSeasonRow);
}

export function createSeason(input: CreateSeasonInput = {}): SeasonSnapshotDto {
  const mode = input.mode ?? 'A';
  if (mode !== 'A') {
    throw new ValidationError(`Mode "${mode}" is not supported yet.`);
  }

  const cartridgeId = input.cartridgeId ?? 'outwit-island';
  let cartridge;
  try {
    cartridge = loadArenaCartridge(cartridgeId);
  } catch (err) {
    throw new ValidationError(
      err instanceof Error ? err.message : `Unknown cartridge "${cartridgeId}".`,
    );
  }

  const seed =
    input.seed !== undefined
      ? Math.trunc(input.seed)
      : crypto.randomInt(1, 1_000_000);
  const seasonId = `s_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

  const initialState = createArenaSeason({
    seasonId,
    cartridge,
    seed,
    budgetUsd: input.budgetUsd,
  });

  const db = getDb();
  const repos = getRepos(db);

  const persistTx = db.transaction(() => {
    repos.seasons.create({
      id: seasonId,
      mode: 'A',
      cartridge_id: cartridge.id,
      status: 'running',
      round: initialState.round,
      slot: initialState.slot,
      seed: initialState.seed,
      vote_rules_json: JSON.stringify(initialState.voteRules),
      spent_usd: 0,
      budget_usd: initialState.budgetUsd,
      winner_id: null,
    });

    repos.agents.insertMany(
      initialState.agents.map((agent) => ({
        id: toDbAgentId(seasonId, agent.id),
        season_id: seasonId,
        name: agent.name,
        archetype: agent.archetype,
        persona_json: JSON.stringify({
          bio: agent.bio,
          strategyStyle: agent.strategyStyle,
          catchphrase: agent.catchphrase,
          personaSummary: agent.personaSummary,
          initialTrustBias: agent.initialTrustBias,
        }),
        status: agent.status,
        eliminated_round: agent.eliminatedRound,
        portrait_key: agent.portraitKey,
      })),
    );

    for (const [agentId, notebook] of Object.entries(initialState.notebooks)) {
      const compacted = compactNotebook(notebook, NOTEBOOK_TOKEN_BUDGET);
      repos.notebooks.upsert({
        agent_id: toDbAgentId(seasonId, agentId),
        season_id: seasonId,
        summary_json: JSON.stringify(compacted),
        token_estimate: estimateNotebookTokens(compacted),
        updated_round: 0,
      });
    }

    for (const edge of initialState.trustEdges) {
      repos.trust.upsertEdge({
        season_id: seasonId,
        from_agent_id: toDbAgentId(seasonId, edge.fromAgentId),
        to_agent_id: toDbAgentId(seasonId, edge.toAgentId),
        score: edge.score,
        updated_round: edge.updatedRound,
      });
    }

    for (const card of initialState.cards) {
      repos.cards.create({
        id: toDbCardId(seasonId, card.id),
        season_id: seasonId,
        owner_agent_id: toDbAgentId(seasonId, card.ownerAgentId),
        kind: card.kind,
        label: card.label,
        charges: card.charges,
        visibility: card.visibility,
        trigger_window: card.triggerWindow,
        consumed_at: card.consumedAt,
      });
    }

    for (const event of initialState.events) {
      repos.events.append({
        season_id: seasonId,
        round: event.round,
        slot: event.slot,
        kind: event.kind,
        zone: event.zone,
        actor_id: event.actorId,
        audience_json: JSON.stringify(event.audienceIds),
        payload_json: JSON.stringify(event.payload),
        created_at: event.createdAt,
      });
    }
  });

  persistTx();

  return buildSnapshotFromDb(db, seasonId);
}

export function getSeasonSnapshot(seasonId: string): SeasonSnapshotDto {
  const db = getDb();
  return buildSnapshotFromDb(db, seasonId);
}

export function updateSeason(
  seasonId: string,
  patch: UpdateSeasonPatch,
): SeasonSummaryDto {
  const db = getDb();
  const seasonsRepo = createSeasonsRepository(db);
  const existing = seasonsRepo.getById(seasonId);
  if (!existing) {
    throw new NotFoundError(`Season "${seasonId}" not found.`);
  }

  if (patch.status !== undefined && existing.status === 'completed') {
    throw new ConflictError(
      `Season "${seasonId}" is already completed and cannot change status.`,
    );
  }

  const nextBudget = patch.budgetUsd ?? existing.budget_usd;
  const nextStatus = patch.status ?? existing.status;
  const updatedAt = new Date().toISOString();

  db.prepare(
    `UPDATE seasons
     SET budget_usd = @budget_usd,
         status = @status,
         updated_at = @updated_at
     WHERE id = @id`,
  ).run({
    id: seasonId,
    budget_usd: nextBudget,
    status: nextStatus,
    updated_at: updatedAt,
  });

  const updated = seasonsRepo.getById(seasonId)!;
  const summary = mapSeasonRow(updated);
  broadcast(seasonId, { type: 'status', season: summary });
  return summary;
}

export async function stepSeason(
  seasonId: string,
  options: StepSeasonOptions = {},
): Promise<StepSeasonResult> {
  const db = getDb();
  const repos = getRepos(db);

  const initialRow = repos.seasons.getById(seasonId);
  if (!initialRow) {
    throw new NotFoundError(`Season "${seasonId}" not found.`);
  }

  const activeSteps = getActiveSteps();
  if (activeSteps.has(seasonId)) {
    throw new ConflictError(
      `Season "${seasonId}" is already advancing a step.`,
    );
  }

  activeSteps.add(seasonId);
  try {
    const count = options.count ?? 1;
    const router = getLLMRouter();
    const allNewEvents: EngineEvent[] = [];
    const stepSummaries: ModeStepSummary[] = [];

    let { state } = buildArenaStateFromDb(db, seasonId);

    for (let i = 0; i < count; i += 1) {
      if (state.status === 'completed') {
        break;
      }

      const prevRound = state.round;
      const stepResult = await stepArenaSlot(state, {
        router,
        forceMock: options.forceMock,
      });

      const nextState = stepResult.state;
      const persistedEvents: EngineEvent[] = [];

      const commitStepTx = db.transaction(() => {
        for (const event of stepResult.newEvents) {
          const row = repos.events.append({
            season_id: seasonId,
            round: event.round,
            slot: event.slot,
            kind: event.kind,
            zone: event.zone,
            actor_id: event.actorId,
            audience_json: JSON.stringify(event.audienceIds),
            payload_json: JSON.stringify(event.payload),
            created_at: event.createdAt,
          });
          persistedEvents.push(mapEventRow(row));
        }

        // Persist agent status updates
        for (const agent of nextState.agents) {
          repos.agents.updateStatus(
            toDbAgentId(seasonId, agent.id),
            agent.status,
            agent.eliminatedRound,
          );
        }

        // Persist compacted O(1) notebooks
        for (const [agentId, notebook] of Object.entries(nextState.notebooks)) {
          const compacted = compactNotebook(notebook, NOTEBOOK_TOKEN_BUDGET);
          repos.notebooks.upsert({
            agent_id: toDbAgentId(seasonId, agentId),
            season_id: seasonId,
            summary_json: JSON.stringify(compacted),
            token_estimate: estimateNotebookTokens(compacted),
            updated_round: prevRound,
          });
        }

        // Persist trust edges
        for (const edge of nextState.trustEdges) {
          repos.trust.upsertEdge({
            season_id: seasonId,
            from_agent_id: toDbAgentId(seasonId, edge.fromAgentId),
            to_agent_id: toDbAgentId(seasonId, edge.toAgentId),
            score: edge.score,
            updated_round: edge.updatedRound,
          });
        }

        // Persist leverage card charges, ownership transfers, and consumption
        const updateCardStmt = db.prepare(`
          UPDATE leverage_cards
          SET owner_agent_id = @owner_agent_id,
              charges = @charges,
              consumed_at = @consumed_at
          WHERE id = @id
        `);
        for (const card of nextState.cards) {
          updateCardStmt.run({
            id: toDbCardId(seasonId, card.id),
            owner_agent_id: toDbAgentId(seasonId, card.ownerAgentId),
            charges: card.charges,
            consumed_at: card.consumedAt,
          });
        }

        repos.seasons.updateState(seasonId, {
          status: nextState.status === 'completed' ? 'completed' : 'running',
          round: nextState.round,
          slot: nextState.slot,
          winner_id: nextState.winnerId,
        });
      });

      commitStepTx();

      const updatedSeasonRow = repos.seasons.getById(seasonId)!;
      const seasonSummary = mapSeasonRow(updatedSeasonRow);

      allNewEvents.push(...persistedEvents);
      stepSummaries.push(stepResult.summary);

      broadcast(seasonId, {
        type: 'step',
        season: seasonSummary,
        events: persistedEvents,
        summary: stepResult.summary,
      });

      // Keep local state in sync with DB-accumulated spend for multi-step loops
      state = {
        ...nextState,
        spentUsd: updatedSeasonRow.spent_usd,
      };
    }

    return {
      snapshot: buildSnapshotFromDb(db, seasonId),
      newEvents: allNewEvents,
      steps: stepSummaries,
    };
  } finally {
    activeSteps.delete(seasonId);
  }
}

export interface ReplayFilterOptions {
  zone?: VisibilityZone;
  round?: number;
  afterSeq?: number;
}

export function getSeasonReplay(
  seasonId: string,
  filters: ReplayFilterOptions = {},
): { season: SeasonSummaryDto; events: EngineEvent[] } {
  const db = getDb();
  const repos = getRepos(db);
  const seasonRow = repos.seasons.getById(seasonId);
  if (!seasonRow) {
    throw new NotFoundError(`Season "${seasonId}" not found.`);
  }

  const rawRows = repos.events.listBySeason(seasonId, {
    round: filters.round,
    afterSeq: filters.afterSeq,
  });
  const mapped = rawRows.map(mapEventRow);
  const filtered = filterEventsForSpectator(mapped, filters.zone);

  return {
    season: mapSeasonRow(seasonRow),
    events: filtered,
  };
}
