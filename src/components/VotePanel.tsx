'use client';

import { useId, useMemo, useState } from 'react';
import type { DeadlockRule, EngineEvent, LeverageCard } from '@/engine/types';

export interface VotePanelAgent {
  id: string;
  name: string;
  archetype?: string;
  status: 'active' | 'eliminated' | 'jury';
  eliminatedRound?: number | null;
}

export interface VotePanelProps {
  events: readonly EngineEvent[];
  agents: readonly VotePanelAgent[];
  cards?: readonly LeverageCard[];
  currentRound: number;
  currentSlot: 1 | 2 | 3;
  winnerId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  className?: string;
}

interface RevealBallotItem {
  index: number;
  voterId: string;
  targetId: string;
  nullified: boolean;
  isRevote: boolean;
  isExtraVote: boolean;
  speech?: string;
}

interface PlayedCardSummary {
  cardId: string;
  cardKind: string;
  cardLabel: string;
  actorId: string | null;
  targetAgentId: string | null;
  summary: string;
}

interface CouncilRoundRecord {
  round: number;
  isFinale: boolean;
  summary: string;
  revoteSummary: string | null;
  ballots: RevealBallotItem[];
  initialBallotCount: number;
  finalTally: Record<string, number>;
  nullifiedVotesFor: Record<string, number>;
  hasTieRevote: boolean;
  tiedIds: string[];
  isDeadlockResolved: boolean;
  deadlockMethod: DeadlockRule | null;
  isNoElimination: boolean;
  wasFinaleTieBreak: boolean;
  blockedVoterIds: string[];
  extraVoteVoterIds: string[];
  consumedCardIds: string[];
  playedCards: PlayedCardSummary[];
  eliminatedId: string | null;
  eliminatedName: string | null;
  eliminatedNextStatus: 'eliminated' | 'jury' | null;
  eliminationLine: string | null;
  finaleWinnerId: string | null;
  finaleWinnerName: string | null;
}

const DEADLOCK_LABELS: Record<DeadlockRule, string> = {
  rock_draw: 'Rock Draw',
  coin_flip: 'Coin Flip',
  fire_making: 'Fire Making',
};

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0,
  );
}

function asNumberRecord(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
    }
  }
  return out;
}

function parseDeadlockMethod(value: unknown): DeadlockRule | null {
  if (
    value === 'rock_draw' ||
    value === 'coin_flip' ||
    value === 'fire_making'
  ) {
    return value;
  }
  return null;
}

function parseVoteOrder(
  raw: unknown,
  options: {
    isRevote: boolean;
    startIndex: number;
    extraVoteSet: ReadonlySet<string>;
    speechesByJuror?: ReadonlyMap<string, string>;
  },
): RevealBallotItem[] {
  if (!Array.isArray(raw)) return [];
  const seenVoterCounts = new Map<string, number>();
  const items: RevealBallotItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.voterId !== 'string' || typeof rec.targetId !== 'string') {
      continue;
    }
    const prevCount = seenVoterCounts.get(rec.voterId) ?? 0;
    seenVoterCounts.set(rec.voterId, prevCount + 1);

    const isExtraVote =
      !options.isRevote &&
      prevCount >= 1 &&
      options.extraVoteSet.has(rec.voterId);

    items.push({
      index: options.startIndex + items.length + 1,
      voterId: rec.voterId,
      targetId: rec.targetId,
      nullified: rec.nullified === true,
      isRevote: options.isRevote,
      isExtraVote,
      speech: options.speechesByJuror?.get(rec.voterId),
    });
  }

  return items;
}

function buildCouncilRecords(
  events: readonly EngineEvent[],
  nameById: ReadonlyMap<string, string>,
  cardsById: ReadonlyMap<string, LeverageCard>,
  seasonWinnerId?: string | null,
): CouncilRoundRecord[] {
  const voteRounds = new Set<number>();
  for (const ev of events) {
    if (ev.kind === 'vote') {
      voteRounds.add(ev.round);
    }
  }

  const sortedRounds = Array.from(voteRounds).sort((a, b) => a - b);
  const records: CouncilRoundRecord[] = [];

  for (const round of sortedRounds) {
    const roundEvents = events.filter((ev) => ev.round === round);
    const voteEvents = roundEvents.filter((ev) => ev.kind === 'vote');
    if (voteEvents.length === 0) continue;

    const firstVote = voteEvents[0]!;
    const isFinale = firstVote.payload.isFinale === true;

    if (isFinale) {
      const speechesByJuror = new Map<string, string>();
      if (Array.isArray(firstVote.payload.speeches)) {
        for (const sp of firstVote.payload.speeches) {
          if (
            sp &&
            typeof sp === 'object' &&
            typeof (sp as Record<string, unknown>).jurorId === 'string' &&
            typeof (sp as Record<string, unknown>).speech === 'string'
          ) {
            speechesByJuror.set(
              String((sp as Record<string, unknown>).jurorId),
              String((sp as Record<string, unknown>).speech).trim(),
            );
          }
        }
      }

      const ballots = parseVoteOrder(firstVote.payload.voteOrder, {
        isRevote: false,
        startIndex: 0,
        extraVoteSet: new Set(),
        speechesByJuror,
      });

      const finalTally = asNumberRecord(firstVote.payload.tally);
      const finaleSystem = roundEvents.find(
        (ev) => ev.kind === 'system' && ev.payload.isFinale === true,
      );

      let winnerId =
        (typeof finaleSystem?.payload.winnerId === 'string'
          ? finaleSystem.payload.winnerId
          : null) ??
        seasonWinnerId ??
        null;

      if (!winnerId) {
        const sortedTally = Object.entries(finalTally).sort(
          (a, b) => b[1] - a[1],
        );
        winnerId = sortedTally[0]?.[0] ?? null;
      }

      const winnerName =
        (typeof finaleSystem?.payload.winnerName === 'string'
          ? finaleSystem.payload.winnerName
          : null) ?? (winnerId ? (nameById.get(winnerId) ?? winnerId) : null);

      records.push({
        round,
        isFinale: true,
        summary:
          typeof firstVote.payload.summary === 'string'
            ? firstVote.payload.summary
            : 'Final Jury ballots have been cast.',
        revoteSummary: null,
        ballots,
        initialBallotCount: ballots.length,
        finalTally,
        nullifiedVotesFor: {},
        hasTieRevote: false,
        tiedIds: asStringArray(firstVote.payload.tiedIds),
        isDeadlockResolved: false,
        deadlockMethod: null,
        isNoElimination: false,
        wasFinaleTieBreak: firstVote.payload.wasTieBreak === true,
        blockedVoterIds: [],
        extraVoteVoterIds: [],
        consumedCardIds: [],
        playedCards: [],
        eliminatedId: null,
        eliminatedName: null,
        eliminatedNextStatus: null,
        eliminationLine: null,
        finaleWinnerId: winnerId,
        finaleWinnerName: winnerName,
      });
      continue;
    }

    const initialVote =
      voteEvents.find((ev) => ev.payload.isRevote !== true) ?? firstVote;
    const revoteEvent =
      voteEvents.find((ev) => ev.payload.isRevote === true) ?? null;
    const terminalVote = revoteEvent ?? initialVote;

    const blockedVoterIds = Array.from(
      new Set([
        ...asStringArray(initialVote.payload.blockedVoterIds),
        ...asStringArray(revoteEvent?.payload.blockedVoterIds),
      ]),
    );
    const extraVoteVoterIds = Array.from(
      new Set([
        ...asStringArray(initialVote.payload.extraVoteVoterIds),
        ...asStringArray(revoteEvent?.payload.extraVoteVoterIds),
      ]),
    );
    const consumedCardIds = Array.from(
      new Set([
        ...asStringArray(initialVote.payload.consumedCardIds),
        ...asStringArray(revoteEvent?.payload.consumedCardIds),
      ]),
    );

    const extraSet = new Set(extraVoteVoterIds);
    const initialBallots = parseVoteOrder(initialVote.payload.voteOrder, {
      isRevote: false,
      startIndex: 0,
      extraVoteSet: extraSet,
    });
    const revoteBallots = revoteEvent
      ? parseVoteOrder(revoteEvent.payload.voteOrder, {
          isRevote: true,
          startIndex: initialBallots.length,
          extraVoteSet: new Set(),
        })
      : [];
    const ballots = [...initialBallots, ...revoteBallots];

    const playedCardEvents = roundEvents.filter(
      (ev) =>
        ev.kind === 'card' &&
        ev.slot === 3 &&
        ev.payload.action === 'play_tribal_card',
    );
    const playedCards: PlayedCardSummary[] = playedCardEvents.map((ev) => {
      const cardId =
        typeof ev.payload.cardId === 'string' ? ev.payload.cardId : 'card';
      const fallbackCard = cardsById.get(cardId);
      const cardKind =
        typeof ev.payload.cardKind === 'string'
          ? ev.payload.cardKind
          : (fallbackCard?.kind ?? 'idol');
      const cardLabel =
        typeof ev.payload.cardLabel === 'string'
          ? ev.payload.cardLabel
          : (fallbackCard?.label ?? cardId);
      const targetAgentId =
        typeof ev.payload.targetAgentId === 'string'
          ? ev.payload.targetAgentId
          : null;
      const actorName = ev.actorId
        ? (nameById.get(ev.actorId) ?? ev.actorId)
        : 'Castaway';
      return {
        cardId,
        cardKind,
        cardLabel,
        actorId: ev.actorId,
        targetAgentId,
        summary:
          typeof ev.payload.summary === 'string'
            ? ev.payload.summary
            : `${actorName} played ${cardLabel}.`,
      };
    });

    // Backfill consumedCardIds if card events were omitted in minimal test fixtures
    const seenPlayedIds = new Set(playedCards.map((c) => c.cardId));
    for (const consumedId of consumedCardIds) {
      if (seenPlayedIds.has(consumedId)) continue;
      const card = cardsById.get(consumedId);
      const ownerName = card
        ? (nameById.get(card.ownerAgentId) ?? card.ownerAgentId)
        : 'Castaway';
      playedCards.push({
        cardId: consumedId,
        cardKind: card?.kind ?? 'leverage',
        cardLabel: card?.label ?? consumedId,
        actorId: card?.ownerAgentId ?? null,
        targetAgentId: null,
        summary: card
          ? `${ownerName} played ${card.label}.`
          : `Leverage card ${consumedId} consumed.`,
      });
    }

    const eliminationEvent = roundEvents.find(
      (ev) => ev.kind === 'elimination',
    );
    const eliminatedId =
      typeof eliminationEvent?.payload.eliminatedId === 'string'
        ? eliminationEvent.payload.eliminatedId
        : null;
    const eliminatedName =
      typeof eliminationEvent?.payload.eliminatedName === 'string'
        ? eliminationEvent.payload.eliminatedName
        : eliminatedId
          ? (nameById.get(eliminatedId) ?? eliminatedId)
          : null;
    const eliminatedNextStatus =
      eliminationEvent?.payload.nextStatus === 'jury'
        ? 'jury'
        : eliminationEvent?.payload.nextStatus === 'eliminated'
          ? 'eliminated'
          : eliminatedId
            ? 'eliminated'
            : null;
    const eliminationLine =
      typeof eliminationEvent?.payload.eliminationLine === 'string'
        ? eliminationEvent.payload.eliminationLine
        : null;

    const hasTieRevote =
      initialVote.payload.status === 'tie_revote' || revoteEvent !== null;
    const isDeadlockResolved =
      terminalVote.payload.status === 'deadlock_resolved' ||
      eliminationEvent?.payload.method === 'rock_draw' ||
      eliminationEvent?.payload.method === 'coin_flip' ||
      eliminationEvent?.payload.method === 'fire_making';
    const deadlockMethod =
      parseDeadlockMethod(terminalVote.payload.deadlockMethod) ??
      parseDeadlockMethod(eliminationEvent?.payload.method);
    const isNoElimination =
      terminalVote.payload.status === 'no_elimination' && !eliminatedId;

    const tiedIds =
      asStringArray(initialVote.payload.tiedIds).length > 0
        ? asStringArray(initialVote.payload.tiedIds)
        : asStringArray(terminalVote.payload.tiedIds);

    records.push({
      round,
      isFinale: false,
      summary:
        typeof initialVote.payload.summary === 'string'
          ? initialVote.payload.summary
          : `Round ${round} Tribal Council ballots cast.`,
      revoteSummary:
        revoteEvent && typeof revoteEvent.payload.summary === 'string'
          ? revoteEvent.payload.summary
          : null,
      ballots,
      initialBallotCount: initialBallots.length,
      finalTally: asNumberRecord(terminalVote.payload.tally),
      nullifiedVotesFor: asNumberRecord(initialVote.payload.nullifiedVotesFor),
      hasTieRevote,
      tiedIds,
      isDeadlockResolved,
      deadlockMethod,
      isNoElimination,
      wasFinaleTieBreak: false,
      blockedVoterIds,
      extraVoteVoterIds,
      consumedCardIds,
      playedCards,
      eliminatedId,
      eliminatedName,
      eliminatedNextStatus,
      eliminationLine,
      finaleWinnerId: null,
      finaleWinnerName: null,
    });
  }

  return records;
}

/**
 * Tab 3 (`Tribal Vote`): Sequential parchment ballot reveal inside a dark-glass frame,
 * leverage card / nullification callouts, tie & deadlock banners, and round selector.
 */
export function VotePanel({
  events,
  agents,
  cards = [],
  currentRound,
  currentSlot,
  winnerId,
  onSelectAgent,
  className = '',
}: VotePanelProps) {
  const roundSelectId = useId();

  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const agent of agents) {
      map.set(agent.id, agent.name);
    }
    return map;
  }, [agents]);

  const cardsById = useMemo(() => {
    const map = new Map<string, LeverageCard>();
    for (const card of cards) {
      map.set(card.id, card);
    }
    return map;
  }, [cards]);

  const councils = useMemo(
    () => buildCouncilRecords(events, nameById, cardsById, winnerId),
    [events, nameById, cardsById, winnerId],
  );

  const [pinnedRound, setPinnedRound] = useState<number | null>(null);
  const [revealedByKey, setRevealedByKey] = useState<Record<string, number>>(
    {},
  );

  const resolveName = (id: string | null | undefined): string => {
    if (!id) return 'Unknown';
    return nameById.get(id) ?? id;
  };

  if (councils.length === 0) {
    return (
      <section
        aria-label="Tribal Vote panel"
        className={[
          'glass-panel mx-auto flex w-full max-w-4xl flex-col gap-5 rounded-2xl p-5 sm:p-6',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber)]">
              Tribal Council
            </p>
            <h2 className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
              Parchment Urn & Vote Reveal
            </h2>
          </div>
          <span className="rounded-full border border-[var(--border-subtle)] bg-white/5 px-3 py-1 font-mono text-xs tabular-nums text-[var(--text-secondary)]">
            Round {currentRound} • Slot {currentSlot}/3
          </span>
        </div>

        <div className="flex min-h-[15rem] flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[rgba(12,17,22,0.56)] p-8 text-center">
          <p className="text-base font-semibold text-[var(--text-primary)]">
            No Tribal Council ballots cast yet
          </p>
          <p className="mt-2 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
            Advance the season to Slot 3 (Tribal Council) to watch hidden
            leverage cards trigger and reveal each parchment ballot from the
            urn.
          </p>
        </div>
      </section>
    );
  }

  const latestCouncil = councils[councils.length - 1]!;
  const activeCouncil =
    (pinnedRound !== null
      ? councils.find((c) => c.round === pinnedRound)
      : undefined) ?? latestCouncil;

  const totalBallots = activeCouncil.ballots.length;
  const councilKey = `${activeCouncil.round}:${totalBallots}`;
  const defaultRevealed = totalBallots > 0 ? 1 : 0;
  const revealedCount = Math.min(
    totalBallots,
    Math.max(0, revealedByKey[councilKey] ?? defaultRevealed),
  );

  const revealedBallots = activeCouncil.ballots.slice(0, revealedCount);
  const currentBallot =
    revealedCount > 0 ? activeCouncil.ballots[revealedCount - 1]! : null;
  const isAllRevealed = revealedCount >= totalBallots;
  const hasReachedRevoteStage =
    activeCouncil.hasTieRevote &&
    (isAllRevealed || revealedCount >= activeCouncil.initialBallotCount);

  // Compute live running tally across revealed ballots (respecting initial vs revote phase)
  const showingRevoteTally =
    currentBallot?.isRevote === true ||
    (isAllRevealed &&
      activeCouncil.ballots.some((b) => b.isRevote));

  const liveCounts = new Map<
    string,
    { valid: number; nullified: number }
  >();
  for (const ballot of revealedBallots) {
    if (showingRevoteTally && !ballot.isRevote) continue;
    if (!showingRevoteTally && ballot.isRevote) continue;
    const entry = liveCounts.get(ballot.targetId) ?? { valid: 0, nullified: 0 };
    if (ballot.nullified) {
      entry.nullified += 1;
    } else {
      entry.valid += 1;
    }
    liveCounts.set(ballot.targetId, entry);
  }

  // If 0 ballots were cast (e.g. all blocked), fall back to terminal tally
  if (totalBallots === 0) {
    for (const [targetId, count] of Object.entries(activeCouncil.finalTally)) {
      liveCounts.set(targetId, {
        valid: count,
        nullified: activeCouncil.nullifiedVotesFor[targetId] ?? 0,
      });
    }
  }

  const sortedLiveTally = Array.from(liveCounts.entries())
    .map(([targetId, counts]) => ({
      targetId,
      name: resolveName(targetId),
      valid: counts.valid,
      nullified: counts.nullified,
    }))
    .sort((a, b) => b.valid - a.valid || b.nullified - a.nullified);

  const handleRevealNext = () => {
    setRevealedByKey((prev) => ({
      ...prev,
      [councilKey]: Math.min(totalBallots, revealedCount + 1),
    }));
  };

  const handleRevealAll = () => {
    setRevealedByKey((prev) => ({
      ...prev,
      [councilKey]: totalBallots,
    }));
  };

  const handleResetReveal = () => {
    setRevealedByKey((prev) => ({
      ...prev,
      [councilKey]: totalBallots > 0 ? 1 : 0,
    }));
  };

  const handleRoundSelect = (nextRound: number) => {
    setPinnedRound(
      nextRound === latestCouncil.round ? null : nextRound,
    );
  };

  const hasModifiers =
    activeCouncil.playedCards.length > 0 ||
    activeCouncil.blockedVoterIds.length > 0 ||
    activeCouncil.extraVoteVoterIds.length > 0;

  return (
    <section
      aria-label="Tribal Vote panel"
      className={[
        'glass-panel mx-auto flex w-full max-w-5xl flex-col gap-5 rounded-2xl p-4 sm:p-6',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Header & Past-Round Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber)]">
            {activeCouncil.isFinale
              ? 'Final Tribal Council'
              : 'Tribal Council'}
          </p>
          <h2 className="mt-1 text-lg font-semibold text-[var(--text-primary)] sm:text-xl">
            {activeCouncil.isFinale
              ? `Round ${activeCouncil.round} • Jury Finale Vote`
              : `Round ${activeCouncil.round} • Parchment Ballot Reveal`}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label
            htmlFor={roundSelectId}
            className="text-xs font-medium text-[var(--text-secondary)]"
          >
            Council Round
          </label>
          <select
            id={roundSelectId}
            aria-label="Select council round"
            value={activeCouncil.round}
            onChange={(event) => handleRoundSelect(Number(event.target.value))}
            className="min-h-[36px] rounded-xl border border-[var(--border-strong)] bg-[var(--surface-bg-deep)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent-amber)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-amber)]/30"
          >
            {councils.map((council) => {
              const tag = council.isFinale
                ? 'Final Jury'
                : council.eliminatedName
                  ? `${council.eliminatedName} out`
                  : council.hasTieRevote
                    ? 'Tie / Revote'
                    : 'No elimination';
              return (
                <option key={council.round} value={council.round}>
                  Round {council.round} — {tag}
                  {council.round === latestCouncil.round ? ' (Latest)' : ''}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      {/* Council Narrative Summary */}
      <p className="text-sm leading-relaxed text-[var(--text-primary)]/95">
        {activeCouncil.summary}
      </p>

      {/* Pre-Read Modifiers: Consumed LeverageCards, Blocked Voters, Extra Votes */}
      {hasModifiers ? (
        <div
          data-testid="council-modifiers"
          className="rounded-xl border border-[var(--accent-amber)]/35 bg-[rgba(28,22,14,0.72)] p-3.5"
        >
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--accent-amber-bright)]">
            Pre-Vote Leverage & Modifiers
          </p>

          {activeCouncil.playedCards.length > 0 ? (
            <ul role="list" className="mt-2.5 space-y-2">
              {activeCouncil.playedCards.map((play, idx) => (
                <li
                  key={`${play.cardId}-${idx}`}
                  data-testid="consumed-card-play"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent-amber)]/30 bg-black/25 px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-[var(--accent-amber)]/60 bg-[rgba(229,154,56,0.18)] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--accent-amber-bright)]">
                      {play.cardKind.replace(/_/g, ' ')}
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {play.cardLabel}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      — {play.summary}
                    </span>
                  </div>
                  <span className="rounded-full border border-[var(--accent-ember)]/50 bg-[rgba(201,95,43,0.16)] px-2 py-0.5 font-mono text-[10px] uppercase text-[#f7bfa3]">
                    Consumed
                  </span>
                </li>
              ))}
            </ul>
          ) : null}

          {activeCouncil.blockedVoterIds.length > 0 ||
          activeCouncil.extraVoteVoterIds.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {activeCouncil.blockedVoterIds.map((voterId) => (
                <span
                  key={`blocked-${voterId}`}
                  data-testid="blocked-voter-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-ember)]/60 bg-[rgba(201,95,43,0.2)] px-2.5 py-1 text-xs font-medium text-[#ffd4be]"
                >
                  <span aria-hidden="true">⊘</span>
                  <span>Vote Blocked: {resolveName(voterId)}</span>
                </span>
              ))}
              {activeCouncil.extraVoteVoterIds.map((voterId) => (
                <span
                  key={`extra-${voterId}`}
                  data-testid="extra-vote-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-amber)]/60 bg-[rgba(229,154,56,0.18)] px-2.5 py-1 text-xs font-medium text-[#ffe3b0]"
                >
                  <span aria-hidden="true">+1</span>
                  <span>Extra Vote: {resolveName(voterId)}</span>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Tie Revote & Deadlock Resolution Callout Banners */}
      {hasReachedRevoteStage ? (
        <div
          data-testid="tie-revote-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent-amber)]/55 bg-[rgba(229,154,56,0.14)] px-4 py-3"
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--accent-amber-bright)]">
              Tie Vote — Revote Triggered
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-primary)]">
              {activeCouncil.tiedIds.length > 0
                ? `Deadlocked between ${activeCouncil.tiedIds
                    .map((id) => resolveName(id))
                    .join(' & ')}.`
                : 'Initial vote ended in a tie.'}{' '}
              {activeCouncil.revoteSummary ?? ''}
            </p>
          </div>
          <span className="rounded-full border border-[var(--accent-amber)]/60 bg-black/30 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase text-[var(--accent-amber-bright)]">
            tie_revote
          </span>
        </div>
      ) : null}

      {isAllRevealed && activeCouncil.isDeadlockResolved ? (
        <div
          data-testid="deadlock-banner"
          data-deadlock-method={activeCouncil.deadlockMethod ?? 'rock_draw'}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent-ember)]/70 bg-[rgba(120,38,18,0.34)] px-4 py-3"
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ffb899]">
              Deadlock Resolved
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-primary)]">
              Tribe remained tied after revote — tiebreaker decided via{' '}
              <strong className="font-semibold text-[#ffe2ad]">
                {activeCouncil.deadlockMethod
                  ? DEADLOCK_LABELS[activeCouncil.deadlockMethod]
                  : 'Tiebreaker'}
              </strong>
              .
            </p>
          </div>
          <span className="rounded-full border border-[var(--accent-ember)]/75 bg-[rgba(201,95,43,0.28)] px-3 py-1 font-mono text-xs font-semibold uppercase tracking-wider text-[#ffe0cf]">
            {activeCouncil.deadlockMethod
              ? DEADLOCK_LABELS[activeCouncil.deadlockMethod]
              : 'Deadlock'}
          </span>
        </div>
      ) : null}

      {/* Main Two-Column Stage: Parchment Ballot Frame + Live Running Tally / Outcome */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Dark-Glass Urn Frame with Inset Warm Parchment Ballot (matching tribal-night.jpg) */}
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--border-strong)] bg-[rgba(12,17,23,0.88)] p-4 shadow-xl lg:col-span-7 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.15em] text-[var(--text-secondary)]">
              {totalBallots > 0
                ? `Ballot ${revealedCount} of ${totalBallots}`
                : '0 Ballots Cast'}
            </span>
            {currentBallot?.isRevote ? (
              <span className="rounded-full border border-[var(--accent-amber)]/60 bg-[rgba(229,154,56,0.18)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--accent-amber-bright)]">
                Revote Ballot
              </span>
            ) : activeCouncil.isFinale ? (
              <span className="rounded-full border border-[var(--accent-amber-bright)]/60 bg-[rgba(229,154,56,0.2)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#ffe5b4]">
                Jury Vote for Winner
              </span>
            ) : null}
          </div>

          {/* Inset Warm Parchment Card */}
          {currentBallot ? (
            <div
              key={`${activeCouncil.round}-ballot-${currentBallot.index}`}
              data-testid="featured-parchment-ballot"
              data-nullified={currentBallot.nullified ? 'true' : 'false'}
              className="parchment-ballot stage-ballot-enter relative flex min-h-[12.5rem] flex-col items-center justify-center rounded-xl px-5 py-6 text-center"
            >
              {/* Subtle Tribal Corner Notches */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 border-l-2 border-t-2 border-[#7a582d]/60"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 top-2.5 h-3.5 w-3.5 border-r-2 border-t-2 border-[#7a582d]/60"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-2.5 left-2.5 h-3.5 w-3.5 border-b-2 border-l-2 border-[#7a582d]/60"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-2.5 right-2.5 h-3.5 w-3.5 border-b-2 border-r-2 border-[#7a582d]/60"
              />

              <p className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-[#5c4122]">
                {activeCouncil.isFinale
                  ? `Jury Vote #${currentBallot.index}`
                  : `Vote #${currentBallot.index}`}
              </p>

              <p
                className={[
                  'mt-2 font-serif text-2xl font-extrabold uppercase tracking-[0.1em] text-[#241608] sm:text-3xl',
                  currentBallot.nullified ? 'line-through decoration-[#9e2a1b] decoration-2' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {resolveName(currentBallot.targetId)}
              </p>

              <p className="mt-2 text-xs font-medium text-[#4f381d]">
                Cast by{' '}
                <strong className="font-bold text-[#2b1d0e]">
                  {resolveName(currentBallot.voterId)}
                </strong>
                {currentBallot.isExtraVote ? ' (Extra Vote)' : ''}
                {currentBallot.isRevote ? ' (Tie Revote)' : ''}
              </p>

              {currentBallot.speech ? (
                <blockquote className="mt-3 max-w-md border-t border-[#8c683b]/35 pt-2.5 text-xs italic leading-relaxed text-[#3d2a14]">
                  “{currentBallot.speech}”
                </blockquote>
              ) : null}

              {currentBallot.nullified ? (
                <div
                  data-testid="nullified-stamp"
                  className="mt-3 inline-flex -rotate-3 items-center gap-1.5 rounded-md border-2 border-[#9e2a1b] bg-[rgba(158,42,27,0.14)] px-3 py-1 font-mono text-xs font-extrabold uppercase tracking-[0.22em] text-[#8f1f11] shadow-sm"
                >
                  <span>NULLIFIED</span>
                  <span className="text-[10px] font-semibold tracking-normal">
                    • Does Not Count
                  </span>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="parchment-ballot flex min-h-[11rem] flex-col items-center justify-center rounded-xl px-5 py-6 text-center">
              <p className="font-serif text-lg font-bold text-[#2b1d0e]">
                No Valid Ballots Recorded
              </p>
              <p className="mt-1 text-xs text-[#5c4122]">
                All eligible votes were blocked or no ballots were cast in this
                council.
              </p>
            </div>
          )}

          {/* Reveal Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRevealNext}
                disabled={isAllRevealed}
                className="min-h-[38px] rounded-xl border border-[var(--accent-amber)] bg-[var(--accent-amber)] px-4 py-2 text-xs font-bold uppercase tracking-wider text-[#14110b] transition-colors hover:bg-[var(--accent-amber-bright)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
              >
                Reveal Next
              </button>
              <button
                type="button"
                onClick={handleRevealAll}
                disabled={isAllRevealed}
                className="min-h-[38px] rounded-xl border border-[var(--border-strong)] bg-white/[0.06] px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)] transition-colors hover:border-[var(--accent-amber)]/70 hover:text-[var(--accent-amber-bright)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
              >
                Reveal All
              </button>
            </div>

            {totalBallots > 1 && revealedCount > 1 ? (
              <button
                type="button"
                onClick={handleResetReveal}
                className="min-h-[34px] rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
              >
                Replay Urn
              </button>
            ) : null}
          </div>
        </div>

        {/* Right: Running Tally & Eliminated / Final Winner Summary */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          {/* Running Ballot Tally */}
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[rgba(14,19,25,0.75)] p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-[0.15em] text-[var(--text-secondary)]">
                {activeCouncil.isFinale
                  ? 'Jury Vote Tally'
                  : showingRevoteTally
                    ? 'Revote Tally'
                    : 'Council Tally'}
              </h3>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                {revealedCount}/{totalBallots} read
              </span>
            </div>

            {sortedLiveTally.length > 0 ? (
              <ul role="list" className="mt-3 space-y-2">
                {sortedLiveTally.map((entry) => (
                  <li
                    key={entry.targetId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] px-3 py-2 text-sm"
                  >
                    {onSelectAgent ? (
                      <button
                        type="button"
                        onClick={() => onSelectAgent(entry.targetId)}
                        className="font-medium text-[var(--text-primary)] underline-offset-2 hover:text-[var(--accent-amber-bright)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
                      >
                        {entry.name}
                      </button>
                    ) : (
                      <span className="font-medium text-[var(--text-primary)]">
                        {entry.name}
                      </span>
                    )}

                    <div className="flex items-center gap-1.5">
                      {entry.nullified > 0 ? (
                        <span className="rounded-full border border-[#c95f2b]/50 bg-[rgba(201,95,43,0.16)] px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#f5b79c]">
                          {entry.nullified} nullified
                        </span>
                      ) : null}
                      <span className="rounded-full bg-[rgba(229,154,56,0.18)] px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--accent-amber-bright)]">
                        {entry.valid} {entry.valid === 1 ? 'vote' : 'votes'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-[var(--text-secondary)]">
                No counted votes yet.
              </p>
            )}
          </div>

          {/* Outcome Card: Revealed once all ballots are read */}
          {isAllRevealed ? (
            activeCouncil.isFinale && activeCouncil.finaleWinnerName ? (
              <div
                data-testid="council-outcome-banner"
                className="rounded-2xl border border-[var(--accent-amber-bright)]/70 bg-[rgba(48,33,12,0.72)] p-4"
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber-bright)]">
                  Sole Survivor Crowned
                </p>
                <p className="mt-1 text-lg font-bold text-[var(--text-primary)]">
                  ★ {activeCouncil.finaleWinnerName}
                </p>
                <p className="mt-1 text-xs text-[#fbe6c2]">
                  Wins the Final Jury Vote
                  {activeCouncil.wasFinaleTieBreak
                    ? ' (via Jury Tiebreaker)'
                    : ''}
                  .
                </p>
              </div>
            ) : activeCouncil.eliminatedName ? (
              <div
                data-testid="council-outcome-banner"
                className="rounded-2xl border border-[var(--accent-ember)]/65 bg-[rgba(62,24,14,0.68)] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#ffb899]">
                    Torch Snuffed
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-[var(--accent-ember)]/60 bg-black/30 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#ffd5be]">
                      Voted Out
                    </span>
                    {activeCouncil.eliminatedNextStatus === 'jury' ? (
                      <span className="rounded-full border border-[var(--accent-amber)]/60 bg-[rgba(229,154,56,0.18)] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#ffe3b0]">
                        Jury Member
                      </span>
                    ) : null}
                  </div>
                </div>
                <p className="mt-1.5 text-lg font-bold text-[var(--text-primary)]">
                  {activeCouncil.eliminatedName}
                </p>
                {activeCouncil.eliminationLine ? (
                  <p className="mt-1 text-xs italic text-[#f7d8c4]">
                    “{activeCouncil.eliminationLine}”
                  </p>
                ) : null}
              </div>
            ) : activeCouncil.isNoElimination ? (
              <div
                data-testid="council-outcome-banner"
                className="rounded-2xl border border-[var(--border-strong)] bg-white/[0.04] p-4"
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber-bright)]">
                  No Elimination
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Every valid ballot was nullified or blocked — no castaway goes
                  home tonight.
                </p>
              </div>
            ) : null
          ) : (
            <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] bg-black/20 p-4 text-center">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                Reveal remaining {totalBallots - revealedCount}{' '}
                {totalBallots - revealedCount === 1 ? 'ballot' : 'ballots'} to
                unveil the final council verdict.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Revealed Parchment Ballots Strip */}
      {revealedBallots.length > 0 ? (
        <div className="border-t border-[var(--border-subtle)] pt-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
            Revealed Ballots ({revealedBallots.length}/{totalBallots})
          </p>
          <ol
            aria-label="Revealed parchment ballots"
            className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
          >
            {revealedBallots.map((ballot) => (
              <li
                key={`slip-${activeCouncil.round}-${ballot.index}`}
                data-testid="revealed-ballot-item"
                data-nullified={ballot.nullified ? 'true' : 'false'}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#8c683b]/55 bg-[rgba(235,212,170,0.1)] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono text-[10px] text-[var(--accent-amber-bright)]">
                    #{ballot.index}
                    {ballot.isRevote ? ' • REVOTE' : ''}
                    {ballot.isExtraVote ? ' • EXTRA' : ''}
                  </span>
                  <p className="truncate font-medium text-[var(--text-primary)]">
                    <span className="text-[var(--text-secondary)]">
                      {resolveName(ballot.voterId)} →{' '}
                    </span>
                    <strong
                      className={
                        ballot.nullified
                          ? 'line-through decoration-[#e06a4b]'
                          : 'text-[#ffe6ba]'
                      }
                    >
                      {resolveName(ballot.targetId)}
                    </strong>
                  </p>
                </div>

                {ballot.nullified ? (
                  <span className="shrink-0 rounded border border-[#d96b38]/70 bg-[rgba(158,42,27,0.28)] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#ffbfa8]">
                    NULLIFIED
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
