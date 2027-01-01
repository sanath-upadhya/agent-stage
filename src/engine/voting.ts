import { z } from 'zod';
import { canPlayCard, consumeCardCharge } from './leverage';
import type { SeededPrng } from './prng';
import type { DeadlockRule, LeverageCard, VoteRuleConfig } from './types';
import { VoteRuleConfigSchema } from './types';

export const VOTE_CARD_WINDOWS = [
  'vote',
  'tribal',
  'tribal_before_vote',
  'tribal_before_read',
  'council',
] as const;

export const VoteCardKindSchema = z.enum([
  'immunity',
  'idol',
  'extra_vote',
  'block_vote',
]);
export type VoteCardKind = z.infer<typeof VoteCardKindSchema>;

export const BallotSchema = z.object({
  voterId: z.string().min(1),
  targetId: z.string().min(1),
  weight: z.number().int().positive().optional(),
  isExtraVote: z.boolean().optional(),
});
export type Ballot = z.infer<typeof BallotSchema>;

export const PlayedVoteCardSchema = z.object({
  cardId: z.string().min(1),
  actorId: z.string().min(1),
  targetId: z.string().min(1).optional(),
});
export type PlayedVoteCard = z.infer<typeof PlayedVoteCardSchema>;

export const VoteRevealEntrySchema = z.object({
  voterId: z.string().min(1),
  targetId: z.string().min(1),
  nullified: z.boolean(),
});
export type VoteRevealEntry = z.infer<typeof VoteRevealEntrySchema>;

export const VoteOutcomeStatusSchema = z.enum([
  'eliminated',
  'tie_revote',
  'deadlock_resolved',
  'no_elimination',
]);
export type VoteOutcomeStatus = z.infer<typeof VoteOutcomeStatusSchema>;

export interface VoteRoundInput {
  eligibleVoterIds: string[];
  eligibleTargetIds: string[];
  immuneAgentIds?: string[];
  ballots: Ballot[];
  playedCards?: PlayedVoteCard[];
  cards: LeverageCard[];
  rules: VoteRuleConfig;
  prng: SeededPrng;
  isRevote?: boolean;
  triggerWindow?: string;
}

export interface VoteOutcome {
  status: VoteOutcomeStatus;
  eliminatedId: string | null;
  tally: Record<string, number>;
  rawTally: Record<string, number>;
  nullifiedVotesFor: Record<string, number>;
  blockedVoterIds: string[];
  extraVoteVoterIds: string[];
  tiedIds: string[];
  consumedCardIds: string[];
  deadlockMethod?: DeadlockRule;
  voteOrder: VoteRevealEntry[];
}

export interface JuryVoteInput {
  jurorIds: string[];
  finalistIds: string[];
  ballots: Ballot[];
  prng: SeededPrng;
  revoteOnTie?: boolean;
  isRevote?: boolean;
}

export interface JuryVoteOutcome {
  winnerId: string | null;
  tally: Record<string, number>;
  voteOrder: VoteRevealEntry[];
  wasTieBreak: boolean;
  tiedIds: string[];
  tieRevote: boolean;
}

const NonEmptyIdArraySchema = z.array(z.string().min(1)).min(1);

function isCardPlayableForVote(
  card: LeverageCard,
  actorId: string,
  triggerWindow?: string,
): boolean {
  if (triggerWindow !== undefined) {
    return canPlayCard(card, actorId, triggerWindow);
  }
  return VOTE_CARD_WINDOWS.some((win) => canPlayCard(card, actorId, win));
}

function orderByReference(
  ids: readonly string[],
  referenceOrder: readonly string[],
): string[] {
  const indexMap = new Map<string, number>();
  referenceOrder.forEach((id, idx) => {
    if (!indexMap.has(id)) {
      indexMap.set(id, idx);
    }
  });
  return [...ids].sort((a, b) => {
    const idxA = indexMap.get(a);
    const idxB = indexMap.get(b);
    if (idxA !== undefined && idxB !== undefined) {
      return idxA - idxB;
    }
    if (idxA !== undefined) return -1;
    if (idxB !== undefined) return 1;
    return a.localeCompare(b);
  });
}

function resolveDeadlock(
  deadlock: DeadlockRule,
  tiedIds: readonly string[],
  eligibleVoterIds: readonly string[],
  immuneSet: ReadonlySet<string>,
  nullifiedTargetSet: ReadonlySet<string>,
  prng: SeededPrng,
): string {
  if (deadlock === 'rock_draw') {
    const tiedSet = new Set(tiedIds);
    const seen = new Set<string>();
    const rockPool: string[] = [];
    for (const voterId of eligibleVoterIds) {
      if (
        !seen.has(voterId) &&
        !tiedSet.has(voterId) &&
        !immuneSet.has(voterId) &&
        !nullifiedTargetSet.has(voterId)
      ) {
        seen.add(voterId);
        rockPool.push(voterId);
      }
    }
    return rockPool.length > 0 ? prng.pick(rockPool) : prng.pick(tiedIds);
  }

  // Both 'coin_flip' and 'fire_making' deterministically select among tiedIds via PRNG
  // ('fire_making' serves as a deterministic hook for future challenge weighting).
  return prng.pick(tiedIds);
}

/**
 * Resolves a single vote round according to the provided `VoteRuleConfig`.
 *
 * Edge-case behavior:
 * - If all cast votes are nullified (or no valid ballots remain), returns
 *   `status: 'no_elimination'` with `eliminatedId: null`.
 * - Under `majority` rules, a candidate must receive strictly more than
 *   `totalValidVotes / 2` votes; otherwise the top candidates enter revote/deadlock.
 * - Under `rock_draw`, eligible voters who are neither tied nor immune (necklace or idol)
 *   draw rocks; if no such voters exist, the draw falls back to `tiedIds`.
 */
export function resolveVoteRound(input: VoteRoundInput): VoteOutcome {
  const rules = VoteRuleConfigSchema.parse(input.rules);
  const eligibleVoterSet = new Set(input.eligibleVoterIds);
  const eligibleTargetSet = new Set(input.eligibleTargetIds);
  const participantSet = new Set([
    ...input.eligibleVoterIds,
    ...input.eligibleTargetIds,
  ]);
  const immuneSet = new Set(input.immuneAgentIds ?? []);

  // Work on local copies so caller's card array is never mutated.
  const cardMap = new Map<string, LeverageCard>();
  for (const card of input.cards) {
    cardMap.set(card.id, card);
  }

  const blockedVoterSet = new Set<string>();
  const extraVoteCounts = new Map<string, number>();
  const extraVoteVoterSet = new Set<string>();
  const nullifiedTargetSet = new Set<string>();
  const consumedCardIds: string[] = [];

  // 1. Validate and apply eligible played cards.
  for (const rawPlay of input.playedCards ?? []) {
    const parsedPlay = PlayedVoteCardSchema.safeParse(rawPlay);
    if (!parsedPlay.success) {
      continue;
    }
    const play = parsedPlay.data;
    if (!participantSet.has(play.actorId)) {
      continue;
    }

    const card = cardMap.get(play.cardId);
    if (!card) {
      continue;
    }

    const parsedKind = VoteCardKindSchema.safeParse(card.kind);
    if (!parsedKind.success) {
      continue;
    }

    if (!isCardPlayableForVote(card, play.actorId, input.triggerWindow)) {
      continue;
    }

    const kind = parsedKind.data;

    if (kind === 'block_vote') {
      if (!play.targetId || !eligibleVoterSet.has(play.targetId)) {
        continue;
      }
      blockedVoterSet.add(play.targetId);
      cardMap.set(card.id, consumeCardCharge(card));
      consumedCardIds.push(card.id);
    } else if (kind === 'extra_vote') {
      extraVoteCounts.set(
        play.actorId,
        (extraVoteCounts.get(play.actorId) ?? 0) + 1,
      );
      extraVoteVoterSet.add(play.actorId);
      cardMap.set(card.id, consumeCardCharge(card));
      consumedCardIds.push(card.id);
    } else if (kind === 'idol' || kind === 'immunity') {
      if (!rules.cardNullification) {
        continue;
      }
      const protectedId = play.targetId ?? play.actorId;
      if (!eligibleTargetSet.has(protectedId)) {
        continue;
      }
      nullifiedTargetSet.add(protectedId);
      cardMap.set(card.id, consumeCardCharge(card));
      consumedCardIds.push(card.id);
    }
  }

  // 2. Filter invalid ballots and track extra-vote allowances.
  const remainingExtraByVoter = new Map<string, number>(extraVoteCounts);
  const seenNormalVoter = new Set<string>();
  const acceptedBallots: Array<{
    voterId: string;
    targetId: string;
    weight: number;
    explicitWeight: boolean;
    isExtraVote: boolean;
  }> = [];

  for (const rawBallot of input.ballots) {
    const parsedBallot = BallotSchema.safeParse(rawBallot);
    if (!parsedBallot.success) {
      continue;
    }
    const ballot = parsedBallot.data;

    if (!eligibleVoterSet.has(ballot.voterId)) {
      continue;
    }
    if (blockedVoterSet.has(ballot.voterId)) {
      continue;
    }
    if (!eligibleTargetSet.has(ballot.targetId)) {
      continue;
    }
    if (!rules.allowSelfVote && ballot.voterId === ballot.targetId) {
      continue;
    }
    if (immuneSet.has(ballot.targetId)) {
      continue;
    }

    if (ballot.isExtraVote) {
      const remaining = remainingExtraByVoter.get(ballot.voterId) ?? 0;
      if (remaining <= 0) {
        continue;
      }
      remainingExtraByVoter.set(ballot.voterId, remaining - 1);
      acceptedBallots.push({
        voterId: ballot.voterId,
        targetId: ballot.targetId,
        weight: ballot.weight ?? 1,
        explicitWeight: ballot.weight !== undefined,
        isExtraVote: true,
      });
    } else {
      if (seenNormalVoter.has(ballot.voterId)) {
        continue;
      }
      seenNormalVoter.add(ballot.voterId);
      acceptedBallots.push({
        voterId: ballot.voterId,
        targetId: ballot.targetId,
        weight: ballot.weight ?? 1,
        explicitWeight: ballot.weight !== undefined,
        isExtraVote: false,
      });
    }
  }

  // If a voter played an extra_vote card without submitting separate `isExtraVote`
  // ballots (and without already specifying an explicit weight > 1), apply the
  // remaining extra vote allowance as additional weight on their normal ballot.
  for (const entry of acceptedBallots) {
    if (!entry.isExtraVote) {
      const unusedExtra = remainingExtraByVoter.get(entry.voterId) ?? 0;
      if (unusedExtra > 0 && (!entry.explicitWeight || entry.weight === 1)) {
        entry.weight += unusedExtra;
        remainingExtraByVoter.set(entry.voterId, 0);
      }
    }
  }

  // 3. Compute rawTally, nullification, tally, and voteOrder.
  const rawTally: Record<string, number> = {};
  const tally: Record<string, number> = {};
  const nullifiedVotesFor: Record<string, number> = {};
  const voteOrder: VoteRevealEntry[] = [];

  for (const entry of acceptedBallots) {
    const isNullified = nullifiedTargetSet.has(entry.targetId);
    rawTally[entry.targetId] = (rawTally[entry.targetId] ?? 0) + entry.weight;

    if (isNullified) {
      nullifiedVotesFor[entry.targetId] =
        (nullifiedVotesFor[entry.targetId] ?? 0) + entry.weight;
    } else {
      tally[entry.targetId] = (tally[entry.targetId] ?? 0) + entry.weight;
    }

    for (let i = 0; i < entry.weight; i += 1) {
      voteOrder.push({
        voterId: entry.voterId,
        targetId: entry.targetId,
        nullified: isNullified,
      });
    }
  }

  const blockedVoterIds = orderByReference(
    Array.from(blockedVoterSet),
    input.eligibleVoterIds,
  );
  const extraVoteVoterIds = orderByReference(
    Array.from(extraVoteVoterSet),
    input.eligibleVoterIds,
  );

  // 4. Edge case: all votes nullified or zero valid votes.
  const tallyEntries = Object.entries(tally).filter(([, count]) => count > 0);
  const totalValidVotes = tallyEntries.reduce((sum, [, count]) => sum + count, 0);

  if (totalValidVotes === 0) {
    return {
      status: 'no_elimination',
      eliminatedId: null,
      tally,
      rawTally,
      nullifiedVotesFor,
      blockedVoterIds,
      extraVoteVoterIds,
      tiedIds: [],
      consumedCardIds,
      voteOrder,
    };
  }

  // 5. Determine leader(s) according to plurality vs majority.
  const maxVotes = Math.max(...tallyEntries.map(([, count]) => count));
  const leaders = orderByReference(
    tallyEntries
      .filter(([, count]) => count === maxVotes)
      .map(([id]) => id),
    input.eligibleTargetIds,
  );

  if (rules.method === 'plurality') {
    if (leaders.length === 1) {
      return {
        status: 'eliminated',
        eliminatedId: leaders[0]!,
        tally,
        rawTally,
        nullifiedVotesFor,
        blockedVoterIds,
        extraVoteVoterIds,
        tiedIds: [],
        consumedCardIds,
        voteOrder,
      };
    }
  } else {
    // Majority requires strictly more than half of all valid non-nullified votes.
    if (leaders.length === 1 && maxVotes > totalValidVotes / 2) {
      return {
        status: 'eliminated',
        eliminatedId: leaders[0]!,
        tally,
        rawTally,
        nullifiedVotesFor,
        blockedVoterIds,
        extraVoteVoterIds,
        tiedIds: [],
        consumedCardIds,
        voteOrder,
      };
    }
  }

  // Determine candidates advancing to tie revote / deadlock.
  let tiedIds = leaders;
  if (rules.method === 'majority' && leaders.length === 1) {
    // No candidate reached a strict majority (e.g. 2-1-1): advance leader + runner-up tier.
    const remainingCounts = tallyEntries
      .filter(([, count]) => count < maxVotes)
      .map(([, count]) => count);
    if (remainingCounts.length > 0) {
      const secondMax = Math.max(...remainingCounts);
      const runnerUps = tallyEntries
        .filter(([, count]) => count === secondMax)
        .map(([id]) => id);
      tiedIds = orderByReference(
        [...leaders, ...runnerUps],
        input.eligibleTargetIds,
      );
    }
  }

  // 6. Tie handling: revote or deterministic deadlock resolution.
  if (!input.isRevote && rules.revoteOnTie) {
    return {
      status: 'tie_revote',
      eliminatedId: null,
      tally,
      rawTally,
      nullifiedVotesFor,
      blockedVoterIds,
      extraVoteVoterIds,
      tiedIds,
      consumedCardIds,
      voteOrder,
    };
  }

  const eliminatedId = resolveDeadlock(
    rules.deadlock,
    tiedIds,
    input.eligibleVoterIds,
    immuneSet,
    nullifiedTargetSet,
    input.prng,
  );

  return {
    status: 'deadlock_resolved',
    eliminatedId,
    tally,
    rawTally,
    nullifiedVotesFor,
    blockedVoterIds,
    extraVoteVoterIds,
    tiedIds,
    consumedCardIds,
    deadlockMethod: rules.deadlock,
    voteOrder,
  };
}

/**
 * Builds the `VoteRoundInput` for a tie-breaker revote round:
 * - Excludes `tiedIds` from voting unless only 2 players remain (or no non-tied voters exist).
 * - Restricts `eligibleTargetIds` to `tiedIds`.
 * - Applies card charge consumption from the previous round so 1-charge cards cannot be replayed.
 * - Sets `isRevote: true`.
 */
export function getRevoteInput(
  previousInput: VoteRoundInput,
  previousOutcome: VoteOutcome,
  revoteBallots: Ballot[],
  revotePlayedCards: PlayedVoteCard[] = [],
): VoteRoundInput {
  const tiedIds = [...previousOutcome.tiedIds];
  const tiedSet = new Set(tiedIds);

  const nonTiedVoters = previousInput.eligibleVoterIds.filter(
    (id) => !tiedSet.has(id),
  );
  const eligibleVoterIds =
    previousInput.eligibleVoterIds.length <= 2 || nonTiedVoters.length === 0
      ? [...previousInput.eligibleVoterIds]
      : nonTiedVoters;

  // Apply consumed card charges from the initial vote without mutating previousInput.cards.
  const consumedCounts = new Map<string, number>();
  for (const cardId of previousOutcome.consumedCardIds) {
    consumedCounts.set(cardId, (consumedCounts.get(cardId) ?? 0) + 1);
  }
  const updatedCards = previousInput.cards.map((card) => {
    let current = card;
    const times = consumedCounts.get(card.id) ?? 0;
    for (let i = 0; i < times; i += 1) {
      if (current.consumedAt === null && current.charges > 0) {
        current = consumeCardCharge(current);
      }
    }
    return current;
  });

  return {
    eligibleVoterIds,
    eligibleTargetIds: tiedIds,
    immuneAgentIds: previousInput.immuneAgentIds
      ? [...previousInput.immuneAgentIds]
      : undefined,
    ballots: revoteBallots,
    playedCards: revotePlayedCards,
    cards: updatedCards,
    rules: previousInput.rules,
    prng: previousInput.prng,
    isRevote: true,
    triggerWindow: previousInput.triggerWindow,
  };
}

/**
 * Resolves a finale jury vote to select the season winner.
 */
export function resolveJuryVote(input: JuryVoteInput): JuryVoteOutcome {
  const jurorIds = NonEmptyIdArraySchema.parse(input.jurorIds);
  const finalistIds = NonEmptyIdArraySchema.parse(input.finalistIds);

  const jurorSet = new Set(jurorIds);
  const finalistSet = new Set(finalistIds);
  const seenJurors = new Set<string>();

  const tally: Record<string, number> = {};
  const voteOrder: VoteRevealEntry[] = [];

  for (const rawBallot of input.ballots) {
    const parsedBallot = BallotSchema.safeParse(rawBallot);
    if (!parsedBallot.success) {
      continue;
    }
    const ballot = parsedBallot.data;
    if (!jurorSet.has(ballot.voterId) || seenJurors.has(ballot.voterId)) {
      continue;
    }
    if (!finalistSet.has(ballot.targetId)) {
      continue;
    }

    seenJurors.add(ballot.voterId);
    const weight = ballot.weight ?? 1;
    tally[ballot.targetId] = (tally[ballot.targetId] ?? 0) + weight;

    for (let i = 0; i < weight; i += 1) {
      voteOrder.push({
        voterId: ballot.voterId,
        targetId: ballot.targetId,
        nullified: false,
      });
    }
  }

  const tallyEntries = Object.entries(tally).filter(([, count]) => count > 0);
  if (tallyEntries.length === 0) {
    if (!input.isRevote && input.revoteOnTie) {
      return {
        winnerId: null,
        tally,
        voteOrder,
        wasTieBreak: false,
        tiedIds: [...finalistIds],
        tieRevote: true,
      };
    }
    return {
      winnerId: input.prng.pick(finalistIds),
      tally,
      voteOrder,
      wasTieBreak: true,
      tiedIds: [...finalistIds],
      tieRevote: false,
    };
  }

  const maxVotes = Math.max(...tallyEntries.map(([, count]) => count));
  const leaders = orderByReference(
    tallyEntries
      .filter(([, count]) => count === maxVotes)
      .map(([id]) => id),
    finalistIds,
  );

  if (leaders.length === 1) {
    return {
      winnerId: leaders[0]!,
      tally,
      voteOrder,
      wasTieBreak: false,
      tiedIds: [],
      tieRevote: false,
    };
  }

  if (!input.isRevote && input.revoteOnTie) {
    return {
      winnerId: null,
      tally,
      voteOrder,
      wasTieBreak: false,
      tiedIds: leaders,
      tieRevote: true,
    };
  }

  return {
    winnerId: input.prng.pick(leaders),
    tally,
    voteOrder,
    wasTieBreak: true,
    tiedIds: leaders,
    tieRevote: false,
  };
}
