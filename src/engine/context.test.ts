import { describe, expect, it } from 'vitest';
import {
  buildAgentContextView,
  buildScrambleContext,
  formatAgentContextText,
  type AgentSummary,
} from './context';
import { NOTEBOOK_TOKEN_BUDGET, estimateNotebookTokens } from './memory';
import {
  PUBLIC_AUDIENCE,
  SPECTATOR_AUDIENCE,
  type AgentNotebook,
  type EngineEvent,
  type LeverageCard,
  type TrustEdge,
} from './types';

const AGENTS: AgentSummary[] = [
  {
    id: 'a1',
    name: 'Maren',
    archetype: 'Strategist',
    status: 'active',
    personaSummary: 'Calm planner who counts votes two rounds ahead.',
  },
  {
    id: 'a2',
    name: 'Devon',
    archetype: 'Charmer',
    status: 'active',
    personaSummary: 'Social glue who trades favors across factions.',
  },
  {
    id: 'a3',
    name: 'Sloane',
    archetype: 'Wildcard',
    status: 'active',
    personaSummary: 'Restless opportunist watching for blindsides.',
  },
  {
    id: 'a4',
    name: 'Bram',
    archetype: 'Loyalist',
    status: 'eliminated',
    personaSummary: 'Voted out in round 1.',
  },
];

function makeEvent(overrides: Partial<EngineEvent>): EngineEvent {
  return {
    round: 2,
    slot: 1,
    kind: 'narrative',
    zone: 'public',
    actorId: 'a1',
    audienceIds: [PUBLIC_AUDIENCE],
    payload: { summary: 'Camp morning chatter' },
    ...overrides,
  };
}

describe('context assembler (zone isolation & O(1) bounds)', () => {
  const publicEvent = makeEvent({
    seq: 1,
    zone: 'public',
    actorId: 'a1',
    audienceIds: [PUBLIC_AUDIENCE],
    payload: { summary: 'PUBLIC_CHALLENGE_RESULT: Maren won immunity.' },
  });

  const secretEventA1 = makeEvent({
    seq: 2,
    kind: 'cutaway',
    zone: 'secret',
    actorId: 'a1',
    audienceIds: ['a1', SPECTATOR_AUDIENCE],
    payload: { line: 'SECRET_IDOL_CONFESSIONAL_A1: I hid the idol under the roots.' },
  });

  const witnessedEventA1A2 = makeEvent({
    seq: 3,
    kind: 'scramble',
    zone: 'witnessed',
    actorId: 'a1',
    audienceIds: ['a1', 'a2'],
    payload: {
      summary: 'WITNESSED_WHISPER_A1_A2: Maren pitched targeting Sloane to Devon.',
    },
  });

  const secretCardA1: LeverageCard = {
    id: 'card-secret-a1',
    ownerAgentId: 'a1',
    kind: 'idol',
    label: 'SECRET_HIDDEN_IDOL_A1',
    charges: 1,
    visibility: 'secret',
    triggerWindow: 'tribal_council',
    consumedAt: null,
  };

  const publicCardA2: LeverageCard = {
    id: 'card-public-a2',
    ownerAgentId: 'a2',
    kind: 'immunity',
    label: 'PUBLIC_IMMUNITY_NECKLACE',
    charges: 1,
    visibility: 'public',
    triggerWindow: 'tribal_council',
    consumedAt: null,
  };

  const trustEdges: TrustEdge[] = [
    { fromAgentId: 'a1', toAgentId: 'a2', score: 45, updatedRound: 1 },
    { fromAgentId: 'a1', toAgentId: 'a3', score: -25, updatedRound: 1 },
    { fromAgentId: 'a1', toAgentId: 'a4', score: 80, updatedRound: 1 }, // eliminated target
    { fromAgentId: 'a2', toAgentId: 'a1', score: -60, updatedRound: 1 }, // incoming to a1, must not leak to a1
    { fromAgentId: 'a2', toAgentId: 'a3', score: 30, updatedRound: 1 },
    { fromAgentId: 'a3', toAgentId: 'a1', score: 15, updatedRound: 1 },
  ];

  const allEvents = [publicEvent, secretEventA1, witnessedEventA1A2];
  const allCards = [secretCardA1, publicCardA2];

  it('never leaks Agent A secret events or secret LeverageCards into Agent B context', () => {
    const viewA1 = buildAgentContextView({
      agentId: 'a1',
      round: 2,
      slot: 2,
      agents: AGENTS,
      events: allEvents,
      cards: allCards,
      trustEdges,
    });

    const viewA2 = buildAgentContextView({
      agentId: 'a2',
      round: 2,
      slot: 2,
      agents: AGENTS,
      events: allEvents,
      cards: allCards,
      trustEdges,
    });

    // Agent A (owner/actor) sees her own secret event and secret card
    expect(viewA1.visibleEvents.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(viewA1.visibleCards.map((c) => c.id)).toEqual([
      'card-secret-a1',
      'card-public-a2',
    ]);

    // Agent B NEVER sees Agent A's secret event or secret LeverageCard
    expect(viewA2.visibleEvents.map((e) => e.seq)).toEqual([1, 3]);
    expect(viewA2.visibleCards.map((c) => c.id)).toEqual(['card-public-a2']);

    const formattedA2 = formatAgentContextText(viewA2);
    expect(formattedA2).not.toContain('SECRET_IDOL_CONFESSIONAL_A1');
    expect(formattedA2).not.toContain('SECRET_HIDDEN_IDOL_A1');
    expect(formattedA2).not.toContain('card-secret-a1');
    expect(formattedA2).toContain('PUBLIC_IMMUNITY_NECKLACE');
  });

  it('only exposes witnessed events to actor and listed observers (never outsiders or __spectator__)', () => {
    const viewA2 = buildAgentContextView({
      agentId: 'a2',
      round: 2,
      slot: 2,
      agents: AGENTS,
      events: allEvents,
      cards: allCards,
      trustEdges,
    });

    const viewA3 = buildAgentContextView({
      agentId: 'a3',
      round: 2,
      slot: 2,
      agents: AGENTS,
      events: allEvents,
      cards: allCards,
      trustEdges,
    });

    // a2 is listed in audienceIds of witnessedEventA1A2
    expect(viewA2.visibleEvents.map((e) => e.seq)).toEqual([1, 3]);

    // a3 is an outsider: sees ONLY public events
    expect(viewA3.visibleEvents.map((e) => e.seq)).toEqual([1]);
    const formattedA3 = formatAgentContextText(viewA3);
    expect(formattedA3).not.toContain('WITNESSED_WHISPER_A1_A2');
    expect(formattedA3).not.toContain('SECRET_IDOL_CONFESSIONAL_A1');

    // Reserved __spectator__ cannot be queried as an agent view
    expect(() =>
      buildAgentContextView({
        agentId: SPECTATOR_AUDIENCE,
        round: 2,
        slot: 2,
        agents: AGENTS,
        events: allEvents,
        cards: allCards,
        trustEdges,
      }),
    ).toThrow();
  });

  it('includes only outgoing directed trust scores to active players', () => {
    const viewA1 = buildAgentContextView({
      agentId: 'a1',
      round: 2,
      slot: 2,
      agents: AGENTS,
      events: allEvents,
      cards: allCards,
      trustEdges,
    });

    // Should contain a1 -> a2 (+45) and a1 -> a3 (-25), sorted descending;
    // excludes eliminated a4 and incoming a2 -> a1 (-60).
    expect(viewA1.trustScores).toEqual([
      { toAgentId: 'a2', toAgentName: 'Devon', score: 45 },
      { toAgentId: 'a3', toAgentName: 'Sloane', score: -25 },
    ]);
  });

  it('keeps agent notebook strictly capped at <= 250 tokens', () => {
    const hugeNotebook: AgentNotebook = {
      goal: 'Win the entire season by orchestrating subtle multi-round alliances while concealing every single strategic card and vote split across the camp.',
      alliances: Array.from(
        { length: 20 },
        (_, i) => `Alliance entry #${i}: detailed secret pact with backup contingency plan`,
      ),
      suspicions: Array.from(
        { length: 20 },
        (_, i) => `Suspicion entry #${i}: observed whispering near the beach at dusk`,
      ),
      recentFacts: Array.from(
        { length: 30 },
        (_, i) => `Fact #${i}: detailed chronicle of camp movements and challenge outcomes`,
      ),
      nextMove:
        'Approach Devon before twilight, test Sloane with a decoy name, and decide whether to hold leverage for tribal council.',
    };

    expect(estimateNotebookTokens(hugeNotebook)).toBeGreaterThan(
      NOTEBOOK_TOKEN_BUDGET,
    );

    const view = buildAgentContextView({
      agentId: 'a1',
      round: 5,
      slot: 2,
      agents: AGENTS,
      events: allEvents,
      cards: allCards,
      trustEdges,
      notebook: hugeNotebook,
    });

    expect(view.notebookTokenEstimate).toBeLessThanOrEqual(NOTEBOOK_TOKEN_BUDGET);
    expect(estimateNotebookTokens(view.notebook)).toBeLessThanOrEqual(
      NOTEBOOK_TOKEN_BUDGET,
    );
  });

  it('applies recentEventLimit after visibility filtering so hidden events do not crowd out visible ones', () => {
    const manyHiddenEvents: EngineEvent[] = Array.from({ length: 12 }, (_, i) =>
      makeEvent({
        seq: 100 + i,
        zone: 'secret',
        actorId: 'a1',
        audienceIds: ['a1'],
        payload: { summary: `Hidden a1 note ${i}` },
      }),
    );

    const viewA3 = buildAgentContextView({
      agentId: 'a3',
      round: 2,
      slot: 2,
      agents: AGENTS,
      events: [publicEvent, ...manyHiddenEvents],
      cards: allCards,
      trustEdges,
      recentEventLimit: 4,
    });

    // Public event is still preserved for a3 even though 12 hidden a1 events occurred afterward
    expect(viewA3.visibleEvents.map((e) => e.seq)).toEqual([1]);
  });

  it('builds a scoped multi-agent scramble context isolating private blocks per active agent', () => {
    const scrambleCtx = buildScrambleContext({
      round: 2,
      slot: 2,
      agents: AGENTS,
      events: allEvents,
      cards: allCards,
      trustEdges,
      notebooks: {
        a1: {
          goal: 'Protect my hidden idol',
          alliances: ['Devon'],
          suspicions: ['Sloane'],
          recentFacts: ['Won immunity'],
          nextMove: 'Lock Devon in',
        },
        a2: {
          goal: 'Play the middle',
          alliances: ['Maren', 'Sloane'],
          suspicions: [],
          recentFacts: [],
          nextMove: 'Gather intel',
        },
      },
      locations: ['Palm Grove', 'Water Well'],
      scenarioPremise: 'Outwit Island Season 1',
    });

    expect(scrambleCtx.activeAgents.map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
    expect(scrambleCtx.eliminatedAgents.map((a) => a.id)).toEqual(['a4']);
    expect(scrambleCtx.publicEvents.map((e) => e.seq)).toEqual([1]);
    expect(scrambleCtx.publicCards.map((c) => c.id)).toEqual(['card-public-a2']);

    // Private scope isolation check
    const scopeA1 = scrambleCtx.agentScopes.find((s) => s.agent.id === 'a1')!;
    const scopeA2 = scrambleCtx.agentScopes.find((s) => s.agent.id === 'a2')!;
    const scopeA3 = scrambleCtx.agentScopes.find((s) => s.agent.id === 'a3')!;

    expect(scopeA1.privateCards.map((c) => c.id)).toEqual(['card-secret-a1']);
    expect(scopeA2.privateCards).toEqual([]);
    expect(scopeA3.privateCards).toEqual([]);

    expect(scopeA1.privateEvents.map((e) => e.seq)).toEqual([2, 3]);
    expect(scopeA2.privateEvents.map((e) => e.seq)).toEqual([3]);
    expect(scopeA3.privateEvents).toEqual([]);

    // Prompt text explicitly isolates private blocks and warns about eliminated agents
    expect(scrambleCtx.promptText).toContain('SHARED PUBLIC CONTEXT');
    expect(scrambleCtx.promptText).toContain(
      '=== PRIVATE SCOPE: Maren (a1) [ONLY a1 KNOWS THIS] ===',
    );
    expect(scrambleCtx.promptText).toContain(
      '=== PRIVATE SCOPE: Devon (a2) [ONLY a2 KNOWS THIS] ===',
    );
    expect(scrambleCtx.promptText).not.toContain(
      '=== PRIVATE SCOPE: Bram (a4)',
    );
  });
});
