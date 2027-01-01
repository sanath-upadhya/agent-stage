import { describe, expect, it, vi } from 'vitest';
import { createMockBrain } from '../llm/mock-brain';
import { createLLMRouter } from '../llm/router';
import type { LLMRequest, LLMResponse, LLMRouter } from '../llm/types';
import type { AgentSummary } from './context';
import { NOTEBOOK_TOKEN_BUDGET, estimateNotebookTokens } from './memory';
import {
  MAX_SCRAMBLE_TRUST_DELTA,
  ScrambleOutputSchema,
  applyScrambleInvariants,
  runOffScreenScramble,
  type ScrambleOutput,
} from './scramble';
import { getTrustScore } from './trust';
import {
  PUBLIC_AUDIENCE,
  SPECTATOR_AUDIENCE,
  type AgentNotebook,
  type EngineEvent,
  type LeverageCard,
  type TrustEdge,
} from './types';
import {
  canAgentViewEvent,
  filterEventsForAgent,
  filterEventsForSpectator,
} from './zones';

const CAST: AgentSummary[] = [
  {
    id: 'a1',
    name: 'Maren',
    archetype: 'Strategist',
    status: 'active',
    personaSummary: 'Calculated alliance builder.',
  },
  {
    id: 'a2',
    name: 'Devon',
    archetype: 'Charmer',
    status: 'active',
    personaSummary: 'Diplomatic swing vote.',
  },
  {
    id: 'a3',
    name: 'Sloane',
    archetype: 'Wildcard',
    status: 'active',
    personaSummary: 'Aggressive blindside hunter.',
  },
  {
    id: 'a4',
    name: 'Nadia',
    archetype: 'Observer',
    status: 'active',
    personaSummary: 'Quietly tracks whispers.',
  },
  {
    id: 'a5',
    name: 'Bram',
    archetype: 'Loyalist',
    status: 'eliminated',
    personaSummary: 'Eliminated in round 1.',
  },
  {
    id: 'a6',
    name: 'Tessa',
    archetype: 'Veteran',
    status: 'jury',
    personaSummary: 'Jury member watching from the sidelines.',
  },
];

function makeInitialState() {
  const trustEdges: TrustEdge[] = [
    { fromAgentId: 'a1', toAgentId: 'a2', score: 20, updatedRound: 1 },
    { fromAgentId: 'a2', toAgentId: 'a1', score: 15, updatedRound: 1 },
    { fromAgentId: 'a3', toAgentId: 'a1', score: -10, updatedRound: 1 },
  ];

  const notebooks: Record<string, AgentNotebook> = {
    a1: {
      goal: 'Reach final three',
      alliances: ['Devon (a2)'],
      suspicions: ['Sloane (a3)'],
      recentFacts: ['Round 1: Bram voted out.'],
      nextMove: 'Verify Devon loyalty.',
    },
    a2: {
      goal: 'Stay in the middle',
      alliances: ['Maren (a1)'],
      suspicions: [],
      recentFacts: ['Round 1: Survived clean vote.'],
      nextMove: 'Listen to Sloane.',
    },
  };

  const cards: LeverageCard[] = [
    {
      id: 'card-clue-a1',
      ownerAgentId: 'a1',
      kind: 'clue',
      label: 'Cove Idol Clue',
      charges: 1,
      visibility: 'secret',
      triggerWindow: 'scramble',
      consumedAt: null,
    },
    {
      id: 'card-idol-a2',
      ownerAgentId: 'a2',
      kind: 'idol',
      label: 'Hidden Immunity Idol',
      charges: 1,
      visibility: 'secret',
      triggerWindow: 'tribal_council',
      consumedAt: null,
    },
    {
      id: 'card-consumed-a3',
      ownerAgentId: 'a3',
      kind: 'clue',
      label: 'Spent Clue',
      charges: 0,
      visibility: 'secret',
      triggerWindow: 'scramble',
      consumedAt: '2027-01-01T00:00:00.000Z',
    },
  ];

  const events: EngineEvent[] = [
    {
      seq: 1,
      round: 2,
      slot: 1,
      kind: 'narrative',
      zone: 'public',
      actorId: 'a1',
      audienceIds: [PUBLIC_AUDIENCE],
      payload: { summary: 'Maren won individual immunity at the ridge.' },
    },
  ];

  return { trustEdges, notebooks, cards, events };
}

describe('off-screen scramble engine', () => {
  it('calls router.complete exactly once with tier "scramble" and ScrambleOutputSchema', async () => {
    const state = makeInitialState();
    const validOutput: ScrambleOutput = {
      conversations: [
        {
          zone: 'secret',
          location: 'Palm Grove',
          participantIds: ['a1', 'a2'],
          summary: 'Maren and Devon lock in their blindside target.',
          quotes: [
            { speakerId: 'a1', line: 'Sloane is gunning for us tonight.' },
            { speakerId: 'a2', line: 'Then Sloane goes home before she can swing Nadia.' },
          ],
        },
        {
          zone: 'witnessed',
          location: 'Water Well',
          participantIds: ['a3', 'a4'],
          witnessIds: ['a2'],
          summary: 'Sloane pitches Nadia while Devon overhears behind the palms.',
          quotes: [
            { speakerId: 'a3', line: 'Help me flush Devon’s advantage tonight.' },
          ],
        },
        {
          zone: 'public',
          location: 'Campfire',
          participantIds: ['a1', 'a3'],
          summary: 'Maren and Sloane trade tense jokes in front of camp.',
          quotes: [
            { speakerId: 'a3', line: 'Nice immunity win—must feel lonely up there.' },
          ],
        },
      ],
      cardActions: [
        {
          action: 'play_clue',
          cardId: 'card-clue-a1',
          actorId: 'a1',
          note: 'Decodes the cove clue quietly.',
        },
        {
          action: 'transfer',
          cardId: 'card-idol-a2',
          actorId: 'a2',
          targetAgentId: 'a1',
          note: 'Hands the idol to Maren for safekeeping.',
        },
      ],
      trustDeltas: [
        { fromAgentId: 'a1', toAgentId: 'a2', delta: 95, reason: 'Huge pact' }, // should clamp to +35
        { fromAgentId: 'a1', toAgentId: 'a2', delta: 20, reason: 'Stacked bonus' }, // cumulative still clamped to +35
        { fromAgentId: 'a2', toAgentId: 'a3', delta: -80, reason: 'Overheard plot' }, // should clamp to -35
      ],
      notebookDeltas: [
        {
          agentId: 'a1',
          addAlliances: ['Devon holding idol trust'],
          addSuspicions: ['Sloane recruiting Nadia'],
          addRecentFacts: Array.from(
            { length: 40 },
            (_, i) => `Verbose round 2 observation #${i} with lots of strategic detail`,
          ),
          nextMove: 'Rally Nadia against Sloane.',
        },
      ],
      cutaways: [
        {
          agentId: 'a1',
          line: 'Devon just handed me his idol. That is the biggest mistake of the season.',
          mood: 'scheming',
        },
        {
          agentId: 'a3',
          line: 'They think I am the decoy, wait until the ballots hit the urn.',
          mood: 'confident',
        },
      ],
    };

    const completeSpy = vi.fn(
      async <T = unknown>(req: LLMRequest<T>): Promise<LLMResponse<T>> => {
        expect(req.tier).toBe('scramble');
        expect(req.schema).toBe(ScrambleOutputSchema);
        const parsed = ScrambleOutputSchema.parse(validOutput);
        return {
          text: JSON.stringify(parsed),
          data: parsed as unknown as T,
          provider: 'gemini_paid',
          model: 'gemini-3.5-flash-lite',
          usage: {
            seasonId: req.seasonId,
            round: req.round,
            slot: req.slot,
            tier: req.tier,
            provider: 'gemini_paid',
            model: 'gemini-3.5-flash-lite',
            inputTokens: 400,
            outputTokens: 250,
            costUsd: 0.001,
            latencyMs: 120,
            fallbackUsed: false,
          },
          attempts: [
            { provider: 'gemini_paid', model: 'gemini-3.5-flash-lite', status: 'ok' },
          ],
        };
      },
    );

    const stubRouter: LLMRouter = {
      complete: <T = unknown>(req: LLMRequest<T>): Promise<LLMResponse<T>> =>
        completeSpy(req) as Promise<LLMResponse<T>>,
      getCircuitStatus: () => [],
      resetCircuits: () => {},
    };

    const result = await runOffScreenScramble({
      seasonId: 'season-1',
      round: 2,
      slot: 2,
      agents: CAST,
      events: state.events,
      cards: state.cards,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      router: stubRouter,
      seed: 42,
      nowIso: '2027-01-01T12:00:00.000Z',
    });

    // Single-call guarantee
    expect(completeSpy).toHaveBeenCalledTimes(1);
    expect(result.usedDeterministicFallback).toBe(false);
    expect(result.rejectedActions).toEqual([]);

    // Conversations properly zoned
    const scrambleEvents = result.events.filter((e) => e.kind === 'scramble');
    expect(scrambleEvents).toHaveLength(3);
    expect(scrambleEvents[0]).toMatchObject({
      zone: 'secret',
      actorId: 'a1',
      audienceIds: ['a1', 'a2'],
    });
    expect(scrambleEvents[1]).toMatchObject({
      zone: 'witnessed',
      actorId: 'a3',
      audienceIds: ['a3', 'a4', 'a2'],
    });
    expect(scrambleEvents[2]).toMatchObject({
      zone: 'public',
      actorId: 'a1',
      audienceIds: [PUBLIC_AUDIENCE],
    });

    // Trust clamped to [-35, +35] per pair per round
    expect(getTrustScore(result.updatedTrustEdges, 'a1', 'a2')).toBe(
      20 + MAX_SCRAMBLE_TRUST_DELTA,
    );
    expect(getTrustScore(result.updatedTrustEdges, 'a2', 'a3')).toBe(
      -MAX_SCRAMBLE_TRUST_DELTA,
    );

    // Card updates applied cleanly
    const updatedClue = result.updatedCards.find((c) => c.id === 'card-clue-a1')!;
    expect(updatedClue.charges).toBe(0);
    expect(updatedClue.consumedAt).toBe('2027-01-01T12:00:00.000Z');

    const transferredIdol = result.updatedCards.find(
      (c) => c.id === 'card-idol-a2',
    )!;
    expect(transferredIdol.ownerAgentId).toBe('a1');
    expect(transferredIdol.charges).toBe(1);

    // Notebook merged and guaranteed <= 250 tokens
    expect(
      estimateNotebookTokens(result.updatedNotebooks.a1!),
    ).toBeLessThanOrEqual(NOTEBOOK_TOKEN_BUDGET);
    expect(result.updatedNotebooks.a1!.nextMove).toBe(
      'Rally Nadia against Sloane.',
    );

    // Cutaways stored as secret to other agents, visible to owner & spectator
    const cutawayEvents = result.events.filter((e) => e.kind === 'cutaway');
    expect(cutawayEvents).toHaveLength(2);
    expect(cutawayEvents[0]).toMatchObject({
      zone: 'secret',
      actorId: 'a1',
      audienceIds: ['a1', SPECTATOR_AUDIENCE],
    });
    expect(canAgentViewEvent(cutawayEvents[0]!, 'a1')).toBe(true);
    expect(canAgentViewEvent(cutawayEvents[0]!, 'a2')).toBe(false);
    expect(canAgentViewEvent(cutawayEvents[0]!, 'a3')).toBe(false);
    expect(canAgentViewEvent(cutawayEvents[0]!, SPECTATOR_AUDIENCE)).toBe(false);
    expect(filterEventsForSpectator(cutawayEvents, 'secret')).toHaveLength(2);
  });

  it('rejects illegal card actions (wrong owner, consumed, missing charges, eliminated target, self-transfer, wrong window) without throwing', () => {
    const state = makeInitialState();
    const illegalOutput: ScrambleOutput = {
      conversations: [],
      cardActions: [
        {
          // Wrong owner (a3 does not own card-clue-a1)
          action: 'play_clue',
          cardId: 'card-clue-a1',
          actorId: 'a3',
          note: 'Attempted theft play',
        },
        {
          // Already consumed / 0 charges
          action: 'play_clue',
          cardId: 'card-consumed-a3',
          actorId: 'a3',
          note: 'Replay spent clue',
        },
        {
          // Eliminated transfer target
          action: 'transfer',
          cardId: 'card-idol-a2',
          actorId: 'a2',
          targetAgentId: 'a5',
          note: 'Transfer to eliminated Bram',
        },
        {
          // Self transfer
          action: 'transfer',
          cardId: 'card-idol-a2',
          actorId: 'a2',
          targetAgentId: 'a2',
          note: 'Transfer to self',
        },
        {
          // Wrong trigger window (tribal_council card played as play_clue in scramble)
          action: 'play_clue',
          cardId: 'card-idol-a2',
          actorId: 'a2',
          note: 'Misplay idol during scramble',
        },
        {
          // Non-existent card
          action: 'reveal',
          cardId: 'card-does-not-exist',
          actorId: 'a1',
          note: 'Hallucinated card',
        },
        {
          // Eliminated actor
          action: 'save',
          cardId: 'card-clue-a1',
          actorId: 'a5',
          note: 'Ghost action',
        },
      ],
      trustDeltas: [],
      notebookDeltas: [],
      cutaways: [],
    };

    const result = applyScrambleInvariants(illegalOutput, {
      round: 2,
      slot: 2,
      agents: CAST,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      cards: state.cards,
    });

    expect(result.rejectedActions).toHaveLength(7);
    expect(result.rejectedActions.every((r) => r.kind === 'card_action')).toBe(
      true,
    );
    expect(result.events.filter((e) => e.kind === 'card')).toHaveLength(0);
    // Original cards remain completely untouched
    expect(result.updatedCards).toEqual(state.cards);
  });

  it('drops eliminated and jury agents from conversations, trust deltas, notebook updates, and cutaways', () => {
    const state = makeInitialState();
    const outputWithEliminated: ScrambleOutput = {
      conversations: [
        {
          // Mixed active + eliminated/jury participants & witnesses -> strips inactive ones
          zone: 'witnessed',
          location: 'Shoreline',
          participantIds: ['a1', 'a5', 'a2', 'a6'],
          witnessIds: ['a5', 'a3', 'a6'],
          summary: 'Whispered huddle with ghosts injected by LLM.',
          quotes: [
            { speakerId: 'a1', line: 'Stick to the plan.' },
            { speakerId: 'a5', line: 'Ghost line should be dropped!' },
            { speakerId: 'a2', line: 'Copy that.' },
          ],
        },
        {
          // Only eliminated/jury participants -> entire conversation rejected
          zone: 'secret',
          participantIds: ['a5', 'a6'],
          summary: 'Dead players plotting.',
          quotes: [{ speakerId: 'a5', line: 'We are eliminated.' }],
        },
      ],
      cardActions: [],
      trustDeltas: [
        { fromAgentId: 'a5', toAgentId: 'a1', delta: 10, reason: 'Eliminated' },
        { fromAgentId: 'a1', toAgentId: 'a6', delta: -10, reason: 'Jury' },
        { fromAgentId: 'a1', toAgentId: 'a1', delta: 15, reason: 'Self' },
      ],
      notebookDeltas: [
        { agentId: 'a5', nextMove: 'Ghost move' },
        { agentId: 'a6', nextMove: 'Jury move' },
      ],
      cutaways: [
        { agentId: 'a5', line: 'Eliminated cutaway' },
        { agentId: 'a6', line: 'Jury cutaway' },
        { agentId: 'a2', line: 'Still standing and ready to play.' },
      ],
    };

    const result = applyScrambleInvariants(outputWithEliminated, {
      round: 2,
      slot: 2,
      agents: CAST,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      cards: state.cards,
    });

    const scrambleEvents = result.events.filter((e) => e.kind === 'scramble');
    expect(scrambleEvents).toHaveLength(1);
    expect(scrambleEvents[0]!.audienceIds).toEqual(['a1', 'a2', 'a3']);
    expect(scrambleEvents[0]!.payload.participantIds).toEqual(['a1', 'a2']);
    expect(scrambleEvents[0]!.payload.witnessIds).toEqual(['a3']);
    expect(scrambleEvents[0]!.payload.quotes).toEqual([
      { speakerId: 'a1', line: 'Stick to the plan.' },
      { speakerId: 'a2', line: 'Copy that.' },
    ]);

    // Only active cutaway survives
    expect(result.cutaways).toEqual([
      { agentId: 'a2', line: 'Still standing and ready to play.' },
    ]);

    // Trust edges unchanged because all 3 deltas were rejected
    expect(result.updatedTrustEdges).toEqual(state.trustEdges);

    // Rejected: 1 conversation + 3 trust deltas + 2 notebook deltas + 2 cutaways = 8
    expect(result.rejectedActions).toHaveLength(8);
  });

  it('produces deterministic social progress end-to-end on MockBrain with zero leakage', async () => {
    const state = makeInitialState();
    const router = createLLMRouter({
      adapters: [],
      mockBrain: createMockBrain({ useGlobalResponders: false }),
    });

    const run1 = await runOffScreenScramble({
      seasonId: 'season-offline',
      round: 2,
      slot: 2,
      agents: CAST,
      events: state.events,
      cards: state.cards,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      router,
      seed: 1337,
      locations: ['Palm Grove', 'Water Well', 'Rocky Cove'],
      forceMock: true,
      nowIso: '2027-01-01T15:00:00.000Z',
    });

    const run2 = await runOffScreenScramble({
      seasonId: 'season-offline',
      round: 2,
      slot: 2,
      agents: CAST,
      events: state.events,
      cards: state.cards,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      router,
      seed: 1337,
      locations: ['Palm Grove', 'Water Well', 'Rocky Cove'],
      forceMock: true,
      nowIso: '2027-01-01T15:00:00.000Z',
    });

    expect(run1.llmResponse.provider).toBe('mock');
    expect(run1.usedDeterministicFallback).toBe(true);
    expect(run1.rejectedActions).toEqual([]);

    // Meaningful social progress occurred offline
    expect(run1.events.filter((e) => e.kind === 'scramble').length).toBeGreaterThanOrEqual(2);
    expect(run1.cutaways.length).toBeGreaterThanOrEqual(2);
    expect(run1.updatedTrustEdges).not.toEqual(state.trustEdges);

    // Identical across identical seeds
    expect(run1.events).toEqual(run2.events);
    expect(run1.updatedTrustEdges).toEqual(run2.updatedTrustEdges);
    expect(run1.updatedNotebooks).toEqual(run2.updatedNotebooks);
    expect(run1.updatedCards).toEqual(run2.updatedCards);
    expect(run1.cutaways).toEqual(run2.cutaways);

    // Every active agent notebook stays <= 250 tokens
    for (const agent of CAST.filter((a) => a.status === 'active')) {
      expect(
        estimateNotebookTokens(run1.updatedNotebooks[agent.id]!),
      ).toBeLessThanOrEqual(NOTEBOOK_TOKEN_BUDGET);
    }

    // No eliminated/jury agent appears in any emitted event audience or actor
    for (const ev of run1.events) {
      expect(ev.actorId).not.toBe('a5');
      expect(ev.actorId).not.toBe('a6');
      expect(ev.audienceIds).not.toContain('a5');
      expect(ev.audienceIds).not.toContain('a6');
    }

    // Secret events and cutaways never leak to non-audience active agents
    const secretBeat = run1.events.find(
      (e) => e.kind === 'scramble' && e.zone === 'secret',
    );
    expect(secretBeat).toBeDefined();
    const outsider = CAST.find(
      (a) => a.status === 'active' && !secretBeat!.audienceIds.includes(a.id),
    )!;
    const outsiderEvents = filterEventsForAgent(run1.events, outsider.id);
    expect(outsiderEvents).not.toContain(secretBeat);
  });

  it('handles private reveal, public reveal, and save card actions without consuming charges', () => {
    const state = makeInitialState();
    const output: ScrambleOutput = {
      conversations: [],
      cardActions: [
        {
          action: 'save',
          cardId: 'card-clue-a1',
          actorId: 'a1',
          note: 'Holding clue for later.',
        },
        {
          action: 'reveal',
          cardId: 'card-idol-a2',
          actorId: 'a2',
          targetAgentId: 'a4',
          note: 'Quietly shows idol to Nadia to build trust.',
        },
        {
          action: 'reveal',
          cardId: 'card-clue-a1',
          actorId: 'a1',
          note: 'Reveals clue publicly to shake up camp.',
        },
      ],
      trustDeltas: [],
      notebookDeltas: [],
      cutaways: [],
    };

    const result = applyScrambleInvariants(output, {
      round: 2,
      slot: 2,
      agents: CAST,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      cards: state.cards,
    });

    expect(result.rejectedActions).toEqual([]);
    const cardEvents = result.events.filter((e) => e.kind === 'card');
    expect(cardEvents).toHaveLength(3);

    // Save is strictly secret to owner
    expect(cardEvents[0]).toMatchObject({
      zone: 'secret',
      actorId: 'a1',
      audienceIds: ['a1'],
    });

    // Private reveal is witnessed only by owner + target, keeping card visibility secret
    expect(cardEvents[1]).toMatchObject({
      zone: 'witnessed',
      actorId: 'a2',
      audienceIds: ['a2', 'a4'],
    });
    const idol = result.updatedCards.find((c) => c.id === 'card-idol-a2')!;
    expect(idol.visibility).toBe('secret');
    expect(idol.charges).toBe(1);

    // Public reveal flips card visibility to public and emits public event without spending charge
    expect(cardEvents[2]).toMatchObject({
      zone: 'public',
      actorId: 'a1',
      audienceIds: [PUBLIC_AUDIENCE],
    });
    const clue = result.updatedCards.find((c) => c.id === 'card-clue-a1')!;
    expect(clue.visibility).toBe('public');
    expect(clue.charges).toBe(1);
    expect(clue.consumedAt).toBeNull();
  });
});

