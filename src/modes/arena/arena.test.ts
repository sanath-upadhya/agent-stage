import { describe, expect, it } from 'vitest';
import { parseCliArgs } from '../../cli/run-season';
import {
  NOTEBOOK_TOKEN_BUDGET,
  estimateNotebookTokens,
} from '../../engine/memory';
import { PUBLIC_AUDIENCE } from '../../engine/types';
import {
  createLLMRouter,
  createMockBrain,
  type LLMRequest,
  type LLMResponse,
  type LLMRouter,
  type TaskTier,
} from '../../llm';
import { getModePlugin } from '../registry';
import {
  buildArenaScramblePrompt,
  buildCampImmunityPrompt,
  buildTribalVotePrompt,
  createArenaSeason,
  loadOutwitIslandCartridge,
  runArenaRound,
  runArenaSeason,
  stepArenaSlot,
} from './index';

function createMockOnlyRouter(): LLMRouter {
  return createLLMRouter({
    adapters: [createMockBrain()],
  });
}

function getEliminationOrder(
  agents: ReturnType<typeof createArenaSeason>['agents'],
): string[] {
  return agents
    .filter((a) => a.eliminatedRound !== null)
    .sort((a, b) => {
      const roundDiff = (a.eliminatedRound ?? 0) - (b.eliminatedRound ?? 0);
      return roundDiff !== 0 ? roundDiff : a.id.localeCompare(b.id);
    })
    .map((a) => a.id);
}

describe('Mode A Engine Runner (Outwit Island)', () => {
  it('runs a full seeded Mode A season end-to-end on MockBrain to a valid finalist winner', async () => {
    const { finalState, usageSummary, usageRecords } = await runArenaSeason({
      seed: 42,
      router: createMockOnlyRouter(),
      forceMock: true,
    });

    expect(finalState.status).toBe('completed');
    expect(finalState.winnerId).not.toBeNull();

    const finalists = finalState.agents.filter((a) => a.status === 'active');
    expect(finalists).toHaveLength(finalState.finalistCount);
    expect(finalists.some((f) => f.id === finalState.winnerId)).toBe(true);

    const jurors = finalState.agents.filter((a) => a.status === 'jury');
    expect(jurors.length).toBeGreaterThanOrEqual(1);

    const eliminatedOrJury = finalState.agents.filter(
      (a) => a.status !== 'active',
    );
    expect(eliminatedOrJury).toHaveLength(8 - finalState.finalistCount);
    for (const agent of eliminatedOrJury) {
      expect(agent.eliminatedRound).not.toBeNull();
    }

    // Usage summary reflects zero-cost MockBrain run and bounded notebooks
    expect(usageRecords.length).toBeGreaterThan(0);
    expect(usageSummary.calls).toBe(usageRecords.length);
    expect(usageSummary.spentUsd).toBe(0);
    expect(usageSummary.byProvider.mock?.calls).toBe(usageRecords.length);
    expect(usageSummary.maxNotebookTokens).toBeLessThanOrEqual(
      NOTEBOOK_TOKEN_BUDGET,
    );

    // Public vote events preserve voteOrder for UI sequential ballot reveal
    const voteEvents = finalState.events.filter((e) => e.kind === 'vote');
    expect(voteEvents.length).toBeGreaterThanOrEqual(6);
    for (const voteEv of voteEvents) {
      expect(Array.isArray(voteEv.payload.voteOrder)).toBe(true);
    }
  });

  it('is strictly deterministic: two runs with the same seed produce identical elimination order and winner', async () => {
    const runA = await runArenaSeason({
      seed: 1337,
      router: createMockOnlyRouter(),
      forceMock: true,
    });
    const runB = await runArenaSeason({
      seed: 1337,
      router: createMockOnlyRouter(),
      forceMock: true,
    });

    expect(runA.finalState.status).toBe('completed');
    expect(runB.finalState.status).toBe('completed');
    expect(runA.finalState.winnerId).toBe(runB.finalState.winnerId);
    expect(getEliminationOrder(runA.finalState.agents)).toEqual(
      getEliminationOrder(runB.finalState.agents),
    );
    expect(runA.finalState.round).toBe(runB.finalState.round);
    expect(runA.finalState.events.length).toBe(runB.finalState.events.length);
  });

  it('keeps every agent notebook strictly <= 250 tokens after every single slot step', async () => {
    const router = createMockOnlyRouter();
    let state = createArenaSeason({ seed: 99 });

    let guard = 0;
    while (state.status !== 'completed' && guard < 40) {
      const stepRes = await stepArenaSlot(state, { router, forceMock: true });
      state = stepRes.state;
      guard += 1;

      for (const agent of state.agents) {
        const nb = state.notebooks[agent.id];
        expect(nb).toBeDefined();
        expect(estimateNotebookTokens(nb!)).toBeLessThanOrEqual(
          NOTEBOOK_TOKEN_BUDGET,
        );
      }
    }

    expect(state.status).toBe('completed');
  });

  it('advances slot-by-slot cleanly (1 -> 2 -> 3 -> next round 1) and supports runArenaRound', async () => {
    const router = createMockOnlyRouter();
    const initial = createArenaSeason({ seed: 7 });

    expect(initial.round).toBe(1);
    expect(initial.slot).toBe(1);
    expect(initial.status).toBe('running');
    expect(initial.events).toHaveLength(1);
    expect(initial.events[0]?.kind).toBe('system');
    expect(initial.events[0]?.zone).toBe('public');

    // Slot 1 -> Slot 2
    const s1 = await stepArenaSlot(initial, { router, forceMock: true });
    expect(s1.summary.round).toBe(1);
    expect(s1.summary.slot).toBe(1);
    expect(s1.state.round).toBe(1);
    expect(s1.state.slot).toBe(2);
    expect(s1.state.immuneAgentId).not.toBeNull();
    expect(s1.newEvents.some((e) => e.kind === 'narrative')).toBe(true);

    // Slot 2 -> Slot 3
    const s2 = await stepArenaSlot(s1.state, { router, forceMock: true });
    expect(s2.summary.round).toBe(1);
    expect(s2.summary.slot).toBe(2);
    expect(s2.state.round).toBe(1);
    expect(s2.state.slot).toBe(3);
    expect(s2.newEvents.some((e) => e.kind === 'scramble')).toBe(true);

    // Slot 3 -> Round 2, Slot 1
    const s3 = await stepArenaSlot(s2.state, { router, forceMock: true });
    expect(s3.summary.round).toBe(1);
    expect(s3.summary.slot).toBe(3);
    expect(s3.state.round).toBe(2);
    expect(s3.state.slot).toBe(1);
    expect(s3.state.immuneAgentId).toBeNull();
    expect(s3.newEvents.some((e) => e.kind === 'vote')).toBe(true);

    // runArenaRound advances Round 2 -> Round 3 in one helper call
    const r2 = await runArenaRound(s3.state, { router, forceMock: true });
    expect(r2.steps).toHaveLength(3);
    expect(r2.state.round).toBe(3);
    expect(r2.state.slot).toBe(1);
  });

  it('enforces the single-call scramble contract (tier: "scramble" called once per elimination round)', async () => {
    const baseRouter = createMockOnlyRouter();
    const callsByRoundAndTier: Array<{
      round: number;
      slot: number;
      tier: TaskTier;
    }> = [];

    const spyRouter: LLMRouter = {
      async complete<T = unknown>(req: LLMRequest<T>): Promise<LLMResponse<T>> {
        callsByRoundAndTier.push({
          round: req.round,
          slot: req.slot,
          tier: req.tier,
        });
        return baseRouter.complete(req);
      },
      getCircuitStatus: () => baseRouter.getCircuitStatus(),
      resetCircuits: () => baseRouter.resetCircuits(),
    };

    const { finalState } = await runArenaSeason({
      seed: 2027,
      router: spyRouter,
      forceMock: true,
    });

    expect(finalState.status).toBe('completed');

    const scrambleCalls = callsByRoundAndTier.filter(
      (c) => c.tier === 'scramble',
    );
    const scrambleRounds = scrambleCalls.map((c) => c.round);
    const uniqueScrambleRounds = new Set(scrambleRounds);

    // Exactly one scramble call per normal round; zero duplicates
    expect(scrambleCalls.length).toBeGreaterThanOrEqual(6);
    expect(uniqueScrambleRounds.size).toBe(scrambleCalls.length);
    for (const call of scrambleCalls) {
      expect(call.slot).toBe(2);
    }
  });

  it('handles idol nullification, extra_vote, block_vote, and tie -> revote -> deadlock without crashing', async () => {
    // Round 1 custom handler forces:
    // - Slot 1: marcus wins immunity
    // - Slot 3 (initial vote): maya plays Banyan Idol (nullifies 2 votes on maya),
    //   chloe plays Extra Vote, tomas plays Vote Block on sarah,
    //   remaining valid votes tie 2-2 between devon and victor -> triggers revote!
    // - Slot 3 (revote): revote stays tied 2-2 -> triggers deterministic rock_draw deadlock!
    let slot3CallCount = 0;

    const scriptedBrain = createMockBrain({
      mockHandler: ({ req }) => {
        if (req.slot === 1 && req.tier === 'narrative') {
          return {
            challengeTitle: 'Cliffside Hold',
            challengeSummary: 'Marcus hangs on longest to claim immunity.',
            campSummary: 'Everyone scrambles after Marcus takes the necklace.',
            location: 'Beach Cove',
            immuneAgentId: 'marcus',
            idolClue: null,
            cutaways: [
              {
                agentId: 'marcus',
                line: 'Safe tonight, ready to watch the fireworks.',
                mood: 'confident',
              },
            ],
          };
        }

        if (req.slot === 3 && req.tier === 'decision') {
          slot3CallCount += 1;
          if (slot3CallCount === 1) {
            return {
              councilSummary: 'Idols, vote blocks, and an extra vote collide!',
              playedCards: [
                {
                  cardId: 'idol-banyan',
                  actorId: 'maya',
                  targetId: 'maya',
                  note: 'Maya plays her Banyan Idol!',
                },
                {
                  cardId: 'extra-vote-well',
                  actorId: 'chloe',
                  note: 'Chloe plays her Extra Vote!',
                },
                {
                  cardId: 'vote-block-shelter',
                  actorId: 'tomas',
                  targetId: 'sarah',
                  note: 'Tomas blocks Sarah from voting!',
                },
              ],
              ballots: [
                { voterId: 'maya', targetId: 'victor' },
                { voterId: 'devon', targetId: 'victor' },
                { voterId: 'victor', targetId: 'devon' },
                { voterId: 'elena', targetId: 'devon' },
                { voterId: 'tomas', targetId: 'maya' }, // nullified by Maya's idol
                { voterId: 'marcus', targetId: 'maya' }, // nullified by Maya's idol
                { voterId: 'chloe', targetId: 'elena' },
                { voterId: 'chloe', targetId: 'tomas', isExtraVote: true },
                { voterId: 'sarah', targetId: 'victor' }, // blocked by Tomas
              ],
              cutaways: [
                {
                  agentId: 'maya',
                  line: 'Playing this idol just saved my entire game.',
                  mood: 'relieved',
                },
              ],
            };
          }

          if (slot3CallCount === 2) {
            // Revote between tied devon & victor -> intentionally deadlock 3-3!
            return {
              councilSummary: 'Nobody budges on the revote!',
              playedCards: [],
              ballots: [
                { voterId: 'maya', targetId: 'victor' },
                { voterId: 'chloe', targetId: 'victor' },
                { voterId: 'sarah', targetId: 'victor' },
                { voterId: 'tomas', targetId: 'devon' },
                { voterId: 'marcus', targetId: 'devon' },
                { voterId: 'elena', targetId: 'devon' },
              ],
              cutaways: [],
            };
          }
        }

        return undefined;
      },
    });

    const router = createLLMRouter({ adapters: [scriptedBrain] });
    const initial = createArenaSeason({ seed: 55 });

    const r1 = await runArenaRound(initial, { router, forceMock: true });

    // All 3 played cards should be consumed
    const idol = r1.state.cards.find((c) => c.id === 'idol-banyan');
    const extra = r1.state.cards.find((c) => c.id === 'extra-vote-well');
    const block = r1.state.cards.find((c) => c.id === 'vote-block-shelter');
    expect(idol?.charges).toBe(0);
    expect(idol?.consumedAt).not.toBeNull();
    expect(extra?.charges).toBe(0);
    expect(block?.charges).toBe(0);

    // Vote events should record initial tie_revote (with nullified votes on maya) + revote deadlock_resolved
    const slot3Votes = r1.newEvents.filter(
      (e) => e.slot === 3 && e.kind === 'vote',
    );
    expect(slot3Votes).toHaveLength(2);
    expect(slot3Votes[0]?.payload.status).toBe('tie_revote');
    expect(
      (slot3Votes[0]?.payload.nullifiedVotesFor as Record<string, number>).maya,
    ).toBe(2);
    expect(slot3Votes[0]?.payload.blockedVoterIds).toEqual(['sarah']);
    expect(slot3Votes[0]?.payload.extraVoteVoterIds).toEqual(['chloe']);

    expect(slot3Votes[1]?.payload.isRevote).toBe(true);
    expect(slot3Votes[1]?.payload.status).toBe('deadlock_resolved');
    expect(slot3Votes[1]?.payload.deadlockMethod).toBe('rock_draw');

    // One player eliminated cleanly via rock_draw, advancing to Round 2
    const elimEvents = r1.newEvents.filter((e) => e.kind === 'elimination');
    expect(elimEvents).toHaveLength(1);
    expect(elimEvents[0]?.payload.method).toBe('rock_draw');
    expect(r1.state.round).toBe(2);
    expect(r1.state.slot).toBe(1);

    // Continuing the rest of the season still completes cleanly!
    const rest = await runArenaSeason({
      initialState: r1.state,
      router: createMockOnlyRouter(),
      forceMock: true,
    });
    expect(rest.finalState.status).toBe('completed');
    expect(rest.finalState.winnerId).not.toBeNull();
  });

  it('enforces strict information-zone isolation in Slot 1, Slot 2, and Slot 3 prompts', () => {
    const cartridge = loadOutwitIslandCartridge();
    const state = createArenaSeason({ seed: 11, cartridge });

    const secretMarker = 'TOP_SECRET_MAYA_PLAN_XYZ999';
    const eventsWithSecret = [
      ...state.events,
      {
        round: 1,
        slot: 2 as const,
        kind: 'scramble' as const,
        zone: 'secret' as const,
        actorId: 'maya',
        audienceIds: ['maya'],
        payload: { summary: secretMarker },
      },
      {
        round: 1,
        slot: 1 as const,
        kind: 'narrative' as const,
        zone: 'public' as const,
        actorId: null,
        audienceIds: [PUBLIC_AUDIENCE],
        payload: { summary: 'Public campfire breakfast.' },
      },
    ];

    // Slot 1 prompt must NOT leak secret events or secret cards
    const slot1 = buildCampImmunityPrompt({
      round: 1,
      cartridge,
      agents: state.agents,
      events: eventsWithSecret,
      cards: state.cards,
    });
    expect(slot1.userPrompt).not.toContain(secretMarker);
    expect(slot1.userPrompt).not.toContain('idol-banyan');

    // Slot 2 delegates to buildScrambleContext: secret marker only in maya's scope, never devon's
    const slot2 = buildArenaScramblePrompt({
      round: 1,
      cartridge,
      agents: state.agents,
      events: eventsWithSecret,
      cards: state.cards,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      immuneAgentId: 'marcus',
    });
    expect(
      slot2.context.agentViews.maya?.visibleEvents.some(
        (e) => e.payload.summary === secretMarker,
      ),
    ).toBe(true);
    expect(
      slot2.context.agentViews.devon?.visibleEvents.some(
        (e) => e.payload.summary === secretMarker,
      ),
    ).toBe(false);
    expect(
      slot2.context.agentViews.devon?.visibleCards.some(
        (c) => c.id === 'idol-banyan',
      ),
    ).toBe(false);

    // Slot 3 strictly zone-gates each active voter's view
    const slot3 = buildTribalVotePrompt({
      round: 1,
      cartridge,
      agents: state.agents,
      events: eventsWithSecret,
      cards: state.cards,
      trustEdges: state.trustEdges,
      notebooks: state.notebooks,
      voteRules: state.voteRules,
      immuneAgentId: 'marcus',
      eligibleVoterIds: state.agents.map((a) => a.id),
      eligibleTargetIds: state.agents.map((a) => a.id),
    });
    expect(
      slot3.agentViews.maya?.visibleCards.some((c) => c.id === 'idol-banyan'),
    ).toBe(true);
    expect(
      slot3.agentViews.devon?.visibleCards.some((c) => c.id === 'idol-banyan'),
    ).toBe(false);
    expect(
      slot3.agentViews.devon?.visibleEvents.some(
        (e) => e.payload.summary === secretMarker,
      ),
    ).toBe(false);
  });

  it('assigns unowned cartridge cards deterministically and integrates with MODE_REGISTRY & CLI args', async () => {
    const cartridge = loadOutwitIslandCartridge();
    const cartridgeWithUnowned = {
      ...cartridge,
      leverageCards: cartridge.leverageCards.map((c, idx) =>
        idx === 0 ? { ...c, initialOwnerId: undefined } : c,
      ),
    };

    const sA = createArenaSeason({
      seed: 77,
      cartridge: cartridgeWithUnowned,
    });
    const sB = createArenaSeason({
      seed: 77,
      cartridge: cartridgeWithUnowned,
    });
    expect(sA.cards[0]?.ownerAgentId).toBe(sB.cards[0]?.ownerAgentId);
    expect(
      sA.agents.some((a) => a.id === sA.cards[0]?.ownerAgentId),
    ).toBe(true);

    // Registry stepSlot hook executes cleanly
    const modeA = getModePlugin('A');
    expect(modeA.stepSlot).toBeDefined();
    const stepSummary = await modeA.stepSlot!({
      seasonId: 'registry-smoke',
      cartridge,
      router: createMockOnlyRouter(),
      seed: 42,
      forceMock: true,
    });
    expect(stepSummary.round).toBe(1);
    expect(stepSummary.slot).toBe(1);
    expect(stepSummary.completed).toBe(false);

    // CLI defaults to mock mode (never burns API credit unless --live is passed)
    expect(parseCliArgs([]).live).toBe(false);
    expect(parseCliArgs(['--seed', '99', '--json'])).toMatchObject({
      live: false,
      seed: 99,
      json: true,
    });
    expect(parseCliArgs(['--live', '--rounds=15'])).toMatchObject({
      live: true,
      maxRounds: 15,
    });
  });
});
