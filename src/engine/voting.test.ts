import { describe, expect, it } from 'vitest';
import { createPrng } from './prng';
import type { LeverageCard, VoteRuleConfig } from './types';
import {
  getRevoteInput,
  resolveJuryVote,
  resolveVoteRound,
  type VoteRoundInput,
} from './voting';

function makeRules(overrides: Partial<VoteRuleConfig> = {}): VoteRuleConfig {
  return {
    method: 'plurality',
    allowSelfVote: false,
    cardNullification: true,
    revoteOnTie: true,
    deadlock: 'rock_draw',
    juryVote: true,
    ...overrides,
  };
}

function makeCard(overrides: Partial<LeverageCard> = {}): LeverageCard {
  return {
    id: 'card-1',
    ownerAgentId: 'a1',
    kind: 'idol',
    label: 'Hidden Immunity Idol',
    charges: 1,
    visibility: 'secret',
    triggerWindow: 'tribal_before_read',
    consumedAt: null,
    ...overrides,
  };
}

describe('Vote rules engine (resolveVoteRound)', () => {
  it('resolves a standard plurality tally and preserves voteOrder', () => {
    const outcome = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3', 'a4', 'a5'],
      eligibleTargetIds: ['a1', 'a2', 'a3', 'a4', 'a5'],
      ballots: [
        { voterId: 'a1', targetId: 'a3' },
        { voterId: 'a2', targetId: 'a3' },
        { voterId: 'a3', targetId: 'a1' },
        { voterId: 'a4', targetId: 'a2' },
        { voterId: 'a5', targetId: 'a4' },
      ],
      cards: [],
      rules: makeRules({ method: 'plurality' }),
      prng: createPrng(42),
    });

    expect(outcome.status).toBe('eliminated');
    expect(outcome.eliminatedId).toBe('a3');
    expect(outcome.tally).toEqual({ a3: 2, a1: 1, a2: 1, a4: 1 });
    expect(outcome.rawTally).toEqual({ a3: 2, a1: 1, a2: 1, a4: 1 });
    expect(outcome.nullifiedVotesFor).toEqual({});
    expect(outcome.tiedIds).toEqual([]);
    expect(outcome.voteOrder).toEqual([
      { voterId: 'a1', targetId: 'a3', nullified: false },
      { voterId: 'a2', targetId: 'a3', nullified: false },
      { voterId: 'a3', targetId: 'a1', nullified: false },
      { voterId: 'a4', targetId: 'a2', nullified: false },
      { voterId: 'a5', targetId: 'a4', nullified: false },
    ]);
  });

  it('enforces strict majority (> totalValidVotes / 2) under majority rules', () => {
    const base = {
      eligibleVoterIds: ['a1', 'a2', 'a3', 'a4'],
      eligibleTargetIds: ['a1', 'a2', 'a3', 'a4'],
      cards: [] as LeverageCard[],
      rules: makeRules({ method: 'majority', revoteOnTie: true }),
      prng: createPrng(10),
    };

    // 2-1-1 split: 2 is NOT strictly greater than 4 / 2 = 2 -> triggers revote
    const noMajority = resolveVoteRound({
      ...base,
      ballots: [
        { voterId: 'a1', targetId: 'a2' },
        { voterId: 'a3', targetId: 'a2' },
        { voterId: 'a2', targetId: 'a3' },
        { voterId: 'a4', targetId: 'a1' },
      ],
    });
    expect(noMajority.status).toBe('tie_revote');
    expect(noMajority.eliminatedId).toBeNull();
    expect(noMajority.tiedIds).toEqual(['a1', 'a2', 'a3']);

    // 3-1 split: 3 > 2 -> strict majority achieved
    const withMajority = resolveVoteRound({
      ...base,
      ballots: [
        { voterId: 'a1', targetId: 'a2' },
        { voterId: 'a3', targetId: 'a2' },
        { voterId: 'a4', targetId: 'a2' },
        { voterId: 'a2', targetId: 'a3' },
      ],
    });
    expect(withMajority.status).toBe('eliminated');
    expect(withMajority.eliminatedId).toBe('a2');
    expect(withMajority.tally).toEqual({ a2: 3, a3: 1 });
  });

  it('rejects self-votes when allowSelfVote is false and allows them when true', () => {
    const ballots = [
      { voterId: 'a1', targetId: 'a1' },
      { voterId: 'a2', targetId: 'a1' },
      { voterId: 'a3', targetId: 'a2' },
    ];

    const rejected = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3'],
      eligibleTargetIds: ['a1', 'a2', 'a3'],
      ballots,
      cards: [],
      rules: makeRules({ allowSelfVote: false, revoteOnTie: true }),
      prng: createPrng(1),
    });
    expect(rejected.rawTally).toEqual({ a1: 1, a2: 1 });
    expect(rejected.status).toBe('tie_revote');
    expect(rejected.tiedIds).toEqual(['a1', 'a2']);

    const allowed = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3'],
      eligibleTargetIds: ['a1', 'a2', 'a3'],
      ballots,
      cards: [],
      rules: makeRules({ allowSelfVote: true }),
      prng: createPrng(1),
    });
    expect(allowed.rawTally).toEqual({ a1: 2, a2: 1 });
    expect(allowed.status).toBe('eliminated');
    expect(allowed.eliminatedId).toBe('a1');
  });

  it('ignores ballots targeting challenge-immune agents or cast by ineligible voters', () => {
    const outcome = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3'],
      eligibleTargetIds: ['a1', 'a2', 'a3'],
      immuneAgentIds: ['a1'],
      ballots: [
        { voterId: 'a2', targetId: 'a1' }, // immune target -> ignored
        { voterId: 'a3', targetId: 'a1' }, // immune target -> ignored
        { voterId: 'ghost', targetId: 'a2' }, // ineligible voter -> ignored
        { voterId: 'a1', targetId: 'a2' }, // valid
      ],
      cards: [],
      rules: makeRules(),
      prng: createPrng(7),
    });

    expect(outcome.status).toBe('eliminated');
    expect(outcome.eliminatedId).toBe('a2');
    expect(outcome.rawTally).toEqual({ a2: 1 });
    expect(outcome.tally).toEqual({ a2: 1 });
  });

  it('nullifies votes via idol/immunity card and eliminates next-highest target', () => {
    const idol = makeCard({
      id: 'idol-a1',
      ownerAgentId: 'a1',
      kind: 'idol',
      triggerWindow: 'tribal_before_read',
    });

    const outcome = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3', 'a4'],
      eligibleTargetIds: ['a1', 'a2', 'a3', 'a4'],
      ballots: [
        { voterId: 'a2', targetId: 'a1' },
        { voterId: 'a3', targetId: 'a1' },
        { voterId: 'a4', targetId: 'a1' },
        { voterId: 'a1', targetId: 'a4' },
      ],
      playedCards: [{ cardId: 'idol-a1', actorId: 'a1' }],
      cards: [idol],
      rules: makeRules({ cardNullification: true }),
      prng: createPrng(99),
    });

    expect(outcome.status).toBe('eliminated');
    expect(outcome.eliminatedId).toBe('a4');
    expect(outcome.rawTally).toEqual({ a1: 3, a4: 1 });
    expect(outcome.tally).toEqual({ a4: 1 });
    expect(outcome.nullifiedVotesFor).toEqual({ a1: 3 });
    expect(outcome.consumedCardIds).toEqual(['idol-a1']);
    expect(outcome.voteOrder).toEqual([
      { voterId: 'a2', targetId: 'a1', nullified: true },
      { voterId: 'a3', targetId: 'a1', nullified: true },
      { voterId: 'a4', targetId: 'a1', nullified: true },
      { voterId: 'a1', targetId: 'a4', nullified: false },
    ]);
    // Input card is never mutated
    expect(idol.charges).toBe(1);
    expect(idol.consumedAt).toBeNull();
  });

  it('respects cardNullification: false by ignoring idol/immunity cards', () => {
    const idol = makeCard({
      id: 'idol-a1',
      ownerAgentId: 'a1',
      kind: 'idol',
    });

    const outcome = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3'],
      eligibleTargetIds: ['a1', 'a2', 'a3'],
      ballots: [
        { voterId: 'a2', targetId: 'a1' },
        { voterId: 'a3', targetId: 'a1' },
        { voterId: 'a1', targetId: 'a2' },
      ],
      playedCards: [{ cardId: 'idol-a1', actorId: 'a1' }],
      cards: [idol],
      rules: makeRules({ cardNullification: false }),
      prng: createPrng(99),
    });

    expect(outcome.status).toBe('eliminated');
    expect(outcome.eliminatedId).toBe('a1');
    expect(outcome.nullifiedVotesFor).toEqual({});
    expect(outcome.consumedCardIds).toEqual([]);
  });

  it('returns no_elimination when all cast votes are nullified', () => {
    const idolA1 = makeCard({ id: 'idol-1', ownerAgentId: 'a1', kind: 'idol' });
    const immA2 = makeCard({
      id: 'imm-2',
      ownerAgentId: 'a3',
      kind: 'immunity',
    });

    const outcome = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3'],
      eligibleTargetIds: ['a1', 'a2', 'a3'],
      ballots: [
        { voterId: 'a2', targetId: 'a1' },
        { voterId: 'a3', targetId: 'a1' },
        { voterId: 'a1', targetId: 'a2' },
      ],
      playedCards: [
        { cardId: 'idol-1', actorId: 'a1' },
        { cardId: 'imm-2', actorId: 'a3', targetId: 'a2' },
      ],
      cards: [idolA1, immA2],
      rules: makeRules({ cardNullification: true }),
      prng: createPrng(5),
    });

    expect(outcome.status).toBe('no_elimination');
    expect(outcome.eliminatedId).toBeNull();
    expect(outcome.rawTally).toEqual({ a1: 2, a2: 1 });
    expect(outcome.tally).toEqual({});
    expect(outcome.nullifiedVotesFor).toEqual({ a1: 2, a2: 1 });
    expect(outcome.consumedCardIds).toEqual(['idol-1', 'imm-2']);
    expect(outcome.voteOrder.every((v) => v.nullified)).toBe(true);
  });

  it('applies block_vote and extra_vote cards and rejects invalid/wrong-owner cards', () => {
    const blockCard = makeCard({
      id: 'block-1',
      ownerAgentId: 'a1',
      kind: 'block_vote',
      triggerWindow: 'tribal_before_vote',
    });
    const extraCard = makeCard({
      id: 'extra-1',
      ownerAgentId: 'a2',
      kind: 'extra_vote',
      triggerWindow: 'tribal_before_vote',
    });
    const stolenCard = makeCard({
      id: 'idol-a3',
      ownerAgentId: 'a3',
      kind: 'idol',
      triggerWindow: 'tribal_before_read',
    });
    const scrambleCard = makeCard({
      id: 'scramble-only',
      ownerAgentId: 'a4',
      kind: 'idol',
      triggerWindow: 'scramble',
    });
    const consumedCard = makeCard({
      id: 'used-extra',
      ownerAgentId: 'a4',
      kind: 'extra_vote',
      charges: 0,
      consumedAt: '2027-01-01T00:00:00.000Z',
    });

    const outcome = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3', 'a4'],
      eligibleTargetIds: ['a1', 'a2', 'a3', 'a4'],
      ballots: [
        { voterId: 'a1', targetId: 'a3' },
        { voterId: 'a2', targetId: 'a3' },
        { voterId: 'a2', targetId: 'a4', isExtraVote: true }, // allowed by extra-1
        { voterId: 'a3', targetId: 'a1' }, // blocked by block-1
        { voterId: 'a4', targetId: 'a1' },
        { voterId: 'a4', targetId: 'a1', isExtraVote: true }, // rejected (used-extra consumed)
      ],
      playedCards: [
        { cardId: 'block-1', actorId: 'a1', targetId: 'a3' },
        { cardId: 'extra-1', actorId: 'a2' },
        { cardId: 'idol-a3', actorId: 'a4', targetId: 'a3' }, // wrong owner -> rejected
        { cardId: 'scramble-only', actorId: 'a4' }, // wrong window -> rejected
        { cardId: 'used-extra', actorId: 'a4' }, // already consumed -> rejected
      ],
      cards: [blockCard, extraCard, stolenCard, scrambleCard, consumedCard],
      rules: makeRules(),
      prng: createPrng(123),
    });

    expect(outcome.status).toBe('eliminated');
    expect(outcome.eliminatedId).toBe('a3');
    expect(outcome.blockedVoterIds).toEqual(['a3']);
    expect(outcome.extraVoteVoterIds).toEqual(['a2']);
    expect(outcome.consumedCardIds).toEqual(['block-1', 'extra-1']);
    expect(outcome.tally).toEqual({ a3: 2, a4: 1, a1: 1 });
  });

  it('auto-boosts ballot weight when extra_vote is played with a single normal ballot', () => {
    const extraCard = makeCard({
      id: 'extra-a1',
      ownerAgentId: 'a1',
      kind: 'extra_vote',
      triggerWindow: 'vote',
    });

    const outcome = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3'],
      eligibleTargetIds: ['a1', 'a2', 'a3'],
      ballots: [
        { voterId: 'a1', targetId: 'a2' },
        { voterId: 'a2', targetId: 'a1' },
        { voterId: 'a3', targetId: 'a1' },
      ],
      playedCards: [{ cardId: 'extra-a1', actorId: 'a1' }],
      cards: [extraCard],
      rules: makeRules({ revoteOnTie: true }),
      prng: createPrng(11),
    });

    // a1's vote counts twice -> 2-2 tie between a1 and a2
    expect(outcome.status).toBe('tie_revote');
    expect(outcome.tally).toEqual({ a2: 2, a1: 2 });
    expect(outcome.voteOrder).toHaveLength(4);
    expect(outcome.tiedIds).toEqual(['a1', 'a2']);
  });
});

describe('Tie -> revote -> deterministic deadlock resolution', () => {
  function runFullTieToDeadlock(
    deadlock: VoteRuleConfig['deadlock'],
    seed: number,
  ) {
    const initialInput: VoteRoundInput = {
      eligibleVoterIds: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'],
      eligibleTargetIds: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'],
      immuneAgentIds: ['a5'], // a5 has challenge immunity
      ballots: [
        { voterId: 'a1', targetId: 'a2' },
        { voterId: 'a3', targetId: 'a2' },
        { voterId: 'a5', targetId: 'a2' },
        { voterId: 'a2', targetId: 'a1' },
        { voterId: 'a4', targetId: 'a1' },
        { voterId: 'a6', targetId: 'a1' },
      ],
      cards: [],
      rules: makeRules({ revoteOnTie: true, deadlock }),
      prng: createPrng(seed),
    };

    const firstOutcome = resolveVoteRound(initialInput);
    expect(firstOutcome.status).toBe('tie_revote');
    expect(firstOutcome.tiedIds).toEqual(['a1', 'a2']);

    // Build revote input: a1 and a2 are excluded from voting, targets restricted to [a1, a2]
    const revoteInput = getRevoteInput(initialInput, firstOutcome, [
      { voterId: 'a1', targetId: 'a2' }, // excluded voter -> ignored
      { voterId: 'a3', targetId: 'a2' },
      { voterId: 'a5', targetId: 'a2' },
      { voterId: 'a4', targetId: 'a1' },
      { voterId: 'a6', targetId: 'a1' },
    ]);

    expect(revoteInput.isRevote).toBe(true);
    expect(revoteInput.eligibleVoterIds).toEqual(['a3', 'a4', 'a5', 'a6']);
    expect(revoteInput.eligibleTargetIds).toEqual(['a1', 'a2']);

    return resolveVoteRound(revoteInput);
  }

  it('resolves rock_draw deterministically among non-tied, non-immune voters', () => {
    const run1 = runFullTieToDeadlock('rock_draw', 2027);
    const run2 = runFullTieToDeadlock('rock_draw', 2027);

    expect(run1).toEqual(run2);
    expect(run1.status).toBe('deadlock_resolved');
    expect(run1.deadlockMethod).toBe('rock_draw');
    expect(run1.tiedIds).toEqual(['a1', 'a2']);
    // Must be drawn from non-tied, non-immune voters: a3, a4, a6 (never a1, a2, or immune a5)
    expect(['a3', 'a4', 'a6']).toContain(run1.eliminatedId);
  });

  it('falls back to tiedIds in rock_draw when no non-tied non-immune voters remain', () => {
    const outcome = resolveVoteRound({
      eligibleVoterIds: ['a1', 'a2', 'a3'],
      eligibleTargetIds: ['a1', 'a2', 'a3'],
      immuneAgentIds: ['a3'],
      ballots: [
        { voterId: 'a1', targetId: 'a2' },
        { voterId: 'a2', targetId: 'a1' },
      ],
      cards: [],
      rules: makeRules({ revoteOnTie: false, deadlock: 'rock_draw' }),
      prng: createPrng(55),
    });

    expect(outcome.status).toBe('deadlock_resolved');
    expect(outcome.deadlockMethod).toBe('rock_draw');
    expect(['a1', 'a2']).toContain(outcome.eliminatedId);
  });

  it('resolves coin_flip and fire_making deterministically among tiedIds', () => {
    const coin1 = runFullTieToDeadlock('coin_flip', 777);
    const coin2 = runFullTieToDeadlock('coin_flip', 777);
    expect(coin1).toEqual(coin2);
    expect(coin1.status).toBe('deadlock_resolved');
    expect(coin1.deadlockMethod).toBe('coin_flip');
    expect(['a1', 'a2']).toContain(coin1.eliminatedId);

    const fire1 = runFullTieToDeadlock('fire_making', 888);
    const fire2 = runFullTieToDeadlock('fire_making', 888);
    expect(fire1).toEqual(fire2);
    expect(fire1.status).toBe('deadlock_resolved');
    expect(fire1.deadlockMethod).toBe('fire_making');
    expect(['a1', 'a2']).toContain(fire1.eliminatedId);
  });

  it('keeps both voters eligible in getRevoteInput when only 2 players remain', () => {
    const prevInput: VoteRoundInput = {
      eligibleVoterIds: ['a1', 'a2'],
      eligibleTargetIds: ['a1', 'a2'],
      ballots: [
        { voterId: 'a1', targetId: 'a2' },
        { voterId: 'a2', targetId: 'a1' },
      ],
      cards: [],
      rules: makeRules({ revoteOnTie: true, deadlock: 'fire_making' }),
      prng: createPrng(33),
    };

    const prevOutcome = resolveVoteRound(prevInput);
    expect(prevOutcome.status).toBe('tie_revote');

    const revoteInput = getRevoteInput(prevInput, prevOutcome, [
      { voterId: 'a1', targetId: 'a2' },
      { voterId: 'a2', targetId: 'a1' },
    ]);

    expect(revoteInput.eligibleVoterIds).toEqual(['a1', 'a2']);
    expect(revoteInput.eligibleTargetIds).toEqual(['a1', 'a2']);
    expect(revoteInput.isRevote).toBe(true);
  });
});

describe('Jury finale vote (resolveJuryVote)', () => {
  it('selects the finalist with the most valid juror votes', () => {
    const outcome = resolveJuryVote({
      jurorIds: ['j1', 'j2', 'j3', 'j4', 'j5'],
      finalistIds: ['f1', 'f2'],
      ballots: [
        { voterId: 'j1', targetId: 'f1' },
        { voterId: 'j2', targetId: 'f2' },
        { voterId: 'j3', targetId: 'f1' },
        { voterId: 'j4', targetId: 'f1' },
        { voterId: 'j5', targetId: 'f2' },
        { voterId: 'non-juror', targetId: 'f2' }, // ignored
        { voterId: 'j5', targetId: 'f2' }, // duplicate juror -> ignored
      ],
      prng: createPrng(100),
    });

    expect(outcome.winnerId).toBe('f1');
    expect(outcome.tally).toEqual({ f1: 3, f2: 2 });
    expect(outcome.wasTieBreak).toBe(false);
    expect(outcome.tieRevote).toBe(false);
    expect(outcome.voteOrder).toHaveLength(5);
  });

  it('breaks jury ties deterministically with the same seed and supports revoteOnTie', () => {
    const baseInput = {
      jurorIds: ['j1', 'j2', 'j3', 'j4'],
      finalistIds: ['f1', 'f2'],
      ballots: [
        { voterId: 'j1', targetId: 'f1' },
        { voterId: 'j2', targetId: 'f2' },
        { voterId: 'j3', targetId: 'f1' },
        { voterId: 'j4', targetId: 'f2' },
      ],
    };

    const revoteOutcome = resolveJuryVote({
      ...baseInput,
      prng: createPrng(404),
      revoteOnTie: true,
    });
    expect(revoteOutcome.tieRevote).toBe(true);
    expect(revoteOutcome.winnerId).toBeNull();
    expect(revoteOutcome.tiedIds).toEqual(['f1', 'f2']);
    expect(revoteOutcome.wasTieBreak).toBe(false);

    const run1 = resolveJuryVote({
      ...baseInput,
      prng: createPrng(404),
    });
    const run2 = resolveJuryVote({
      ...baseInput,
      prng: createPrng(404),
    });

    expect(run1).toEqual(run2);
    expect(run1.wasTieBreak).toBe(true);
    expect(run1.tieRevote).toBe(false);
    expect(['f1', 'f2']).toContain(run1.winnerId);
  });
});
