'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { EngineEvent, VisibilityZone } from '@/engine/types';

export type WhisperFilter = 'all' | 'public' | 'witnessed' | 'secret' | 'cutaway';

export interface WhisperFeedAgent {
  id: string;
  name: string;
  archetype?: string;
}

export interface WhisperFeedProps {
  events: readonly EngineEvent[];
  agents: readonly WhisperFeedAgent[];
  filter?: WhisperFilter;
  onFilterChange?: (filter: WhisperFilter) => void;
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  className?: string;
}

interface ScrambleQuoteView {
  speakerId: string;
  line: string;
}

const FILTER_OPTIONS: ReadonlyArray<{ id: WhisperFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'public', label: 'Public' },
  { id: 'witnessed', label: 'Witnessed' },
  { id: 'secret', label: 'Secret' },
  { id: 'cutaway', label: 'Cutaways' },
];

type BadgeVariant = 'PUBLIC' | 'WITNESSED' | 'SECRET' | 'CONFESSIONAL';

const BADGE_STYLES: Record<BadgeVariant, string> = {
  PUBLIC:
    'border-[var(--border-strong)] bg-white/10 text-[var(--text-primary)]',
  WITNESSED:
    'border-[var(--accent-amber)]/55 bg-[rgba(229,154,56,0.16)] text-[var(--accent-amber-bright)]',
  SECRET:
    'border-[var(--accent-ember)]/60 bg-[rgba(201,95,43,0.2)] text-[#f7bfa3]',
  CONFESSIONAL:
    'border-[#d96b38]/70 bg-[rgba(66,24,14,0.85)] text-[#ffd7be]',
};

function matchesFilter(event: EngineEvent, filter: WhisperFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'cutaway') return event.kind === 'cutaway';
  return event.zone === (filter as VisibilityZone);
}

function getZoneBadge(event: EngineEvent): BadgeVariant {
  if (event.kind === 'cutaway') return 'CONFESSIONAL';
  if (event.zone === 'witnessed') return 'WITNESSED';
  if (event.zone === 'secret') return 'SECRET';
  return 'PUBLIC';
}

function readString(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

function readStringArray(
  payload: Record<string, unknown>,
  key: string,
): string[] {
  const value = payload[key];
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0,
  );
}

function readQuotes(payload: Record<string, unknown>): ScrambleQuoteView[] {
  const raw = payload.quotes;
  if (!Array.isArray(raw)) return [];
  const quotes: ScrambleQuoteView[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>).speakerId === 'string' &&
      typeof (item as Record<string, unknown>).line === 'string'
    ) {
      const speakerId = String((item as Record<string, unknown>).speakerId);
      const line = String((item as Record<string, unknown>).line).trim();
      if (line.length > 0) {
        quotes.push({ speakerId, line });
      }
    }
  }
  return quotes;
}

/**
 * Tab 2: Filterable chronological feed covering Public, Witnessed, Secret,
 * and Confessional Cutaway communications.
 */
export function WhisperFeed({
  events,
  agents,
  filter: controlledFilter,
  onFilterChange,
  selectedAgentId,
  onSelectAgent,
  className = '',
}: WhisperFeedProps) {
  const [uncontrolledFilter, setUncontrolledFilter] =
    useState<WhisperFilter>('all');
  const [autoScroll, setAutoScroll] = useState(true);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const activeFilter = controlledFilter ?? uncontrolledFilter;

  const setFilter = (next: WhisperFilter) => {
    if (controlledFilter === undefined) {
      setUncontrolledFilter(next);
    }
    onFilterChange?.(next);
  };

  const agentNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const agent of agents) {
      map.set(agent.id, agent.name);
    }
    return map;
  }, [agents]);

  const counts = useMemo(() => {
    const result: Record<WhisperFilter, number> = {
      all: events.length,
      public: 0,
      witnessed: 0,
      secret: 0,
      cutaway: 0,
    };
    for (const event of events) {
      if (event.zone === 'public') result.public += 1;
      if (event.zone === 'witnessed') result.witnessed += 1;
      if (event.zone === 'secret') result.secret += 1;
      if (event.kind === 'cutaway') result.cutaway += 1;
    }
    return result;
  }, [events]);

  const filteredEvents = useMemo(
    () => events.filter((event) => matchesFilter(event, activeFilter)),
    [events, activeFilter],
  );

  useEffect(() => {
    if (!autoScroll) return;
    const target = feedEndRef.current;
    if (!target || typeof target.scrollIntoView !== 'function') return;
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      block: 'end',
    });
  }, [filteredEvents.length, autoScroll]);

  const resolveName = (id: string | null): string => {
    if (!id) return 'Host';
    return agentNameMap.get(id) ?? id;
  };

  return (
    <section
      aria-label="Whisper Chat feed"
      className={[
        'glass-panel flex h-full flex-col overflow-hidden rounded-2xl',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Header & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
        <div
          role="group"
          aria-label="Filter events by visibility zone"
          className="flex flex-wrap items-center gap-1.5"
        >
          {FILTER_OPTIONS.map((option) => {
            const isActive = activeFilter === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setFilter(option.id)}
                className={[
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                  'min-h-[30px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]',
                  isActive
                    ? 'border-[var(--accent-amber)] bg-[rgba(229,154,56,0.2)] text-[var(--accent-amber-bright)]'
                    : 'border-[var(--border-subtle)] bg-white/[0.03] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]',
                ].join(' ')}
              >
                <span>{option.label}</span>
                <span className="rounded-full bg-black/30 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                  {counts[option.id]}
                </span>
              </button>
            );
          })}
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(event) => setAutoScroll(event.target.checked)}
            className="h-4 w-4 rounded border-[var(--border-strong)] bg-black/40 accent-[var(--accent-amber)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          />
          <span>Auto-scroll</span>
        </label>
      </div>

      {/* Chronological Event List */}
      <div className="glass-scroll flex-1 overflow-y-auto px-4 py-3">
        {filteredEvents.length === 0 ? (
          <div className="flex h-40 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              No messages in this channel yet
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Step the season forward or switch visibility filters to inspect camp chatter.
            </p>
          </div>
        ) : (
          <ol className="space-y-3">
            {filteredEvents.map((event, idx) => {
              const badge = getZoneBadge(event);
              const speakerName = resolveName(event.actorId);
              const location = readString(event.payload, 'location');
              const challengeTitle = readString(event.payload, 'challengeTitle');
              const summary = readString(event.payload, 'summary');
              const cutawayLine = readString(event.payload, 'line');
              const cutawayMood = readString(event.payload, 'mood');
              const note = readString(event.payload, 'note');
              const clueText = readString(event.payload, 'clueText');
              const eliminationLine = readString(
                event.payload,
                'eliminationLine',
              );
              const quotes = readQuotes(event.payload);
              const participants = readStringArray(
                event.payload,
                'participantIds',
              );
              const witnesses = readStringArray(event.payload, 'witnessIds');
              const isHighlightedActor = Boolean(
                selectedAgentId &&
                  (event.actorId === selectedAgentId ||
                    participants.includes(selectedAgentId)),
              );

              const key =
                event.seq !== undefined
                  ? `ev-${event.seq}`
                  : `ev-${event.round}-${event.slot}-${event.kind}-${idx}`;

              return (
                <li
                  key={key}
                  data-testid="whisper-feed-item"
                  data-zone={event.zone}
                  data-kind={event.kind}
                  className={[
                    'rounded-xl border p-3.5 transition-colors',
                    event.kind === 'cutaway'
                      ? 'border-[#d96b38]/40 bg-[rgba(42,18,12,0.58)]'
                      : isHighlightedActor
                        ? 'border-[var(--accent-amber)]/50 bg-[rgba(229,154,56,0.08)]'
                        : 'border-[var(--border-subtle)] bg-[rgba(14,19,25,0.68)]',
                  ].join(' ')}
                >
                  {/* Event Meta Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={[
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider',
                          BADGE_STYLES[badge],
                        ].join(' ')}
                      >
                        {badge === 'CONFESSIONAL' ? (
                          <span
                            aria-hidden="true"
                            className="inline-block h-1.5 w-1.5 rounded-full bg-[#ff7340]"
                          />
                        ) : null}
                        {badge}
                      </span>

                      {event.actorId && onSelectAgent ? (
                        <button
                          type="button"
                          onClick={() => onSelectAgent(event.actorId!)}
                          className="text-sm font-semibold text-[var(--text-primary)] underline-offset-2 hover:text-[var(--accent-amber-bright)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
                        >
                          {speakerName}
                        </button>
                      ) : (
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {speakerName}
                        </span>
                      )}

                      {location ? (
                        <span className="rounded-full border border-[var(--border-subtle)] bg-white/[0.04] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                          {location}
                        </span>
                      ) : null}

                      {cutawayMood ? (
                        <span className="rounded-full border border-[#d96b38]/30 bg-black/25 px-2 py-0.5 text-[11px] capitalize text-[#f5b79c]">
                          {cutawayMood}
                        </span>
                      ) : null}
                    </div>

                    <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                      R{event.round} • S{event.slot}
                    </span>
                  </div>

                  {/* Challenge Title / Summary */}
                  {challengeTitle ? (
                    <p className="mt-2 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--accent-amber-bright)]">
                      {challengeTitle}
                    </p>
                  ) : null}

                  {summary ? (
                    <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-primary)]">
                      {summary}
                    </p>
                  ) : null}

                  {/* Confessional Cutaway Quote */}
                  {cutawayLine ? (
                    <blockquote className="mt-2 border-l-2 border-[var(--accent-ember)] pl-3 text-sm italic leading-relaxed text-[#fbead9]">
                      “{cutawayLine}”
                    </blockquote>
                  ) : null}

                  {/* Card Note / Clue */}
                  {note && note !== summary ? (
                    <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-primary)]">
                      {note}
                    </p>
                  ) : null}

                  {clueText ? (
                    <p className="mt-2 rounded-lg border border-[var(--accent-amber)]/35 bg-[rgba(229,154,56,0.1)] px-3 py-2 text-xs leading-relaxed text-[#fbe6c2]">
                      {clueText}
                    </p>
                  ) : null}

                  {eliminationLine ? (
                    <p className="mt-1.5 text-xs italic text-[var(--accent-amber-bright)]">
                      “{eliminationLine}”
                    </p>
                  ) : null}

                  {/* Scramble Dialogue Quotes */}
                  {quotes.length > 0 ? (
                    <div className="mt-2.5 space-y-1.5 border-l-2 border-[var(--accent-amber)]/40 pl-3">
                      {quotes.map((quote, qIdx) => (
                        <p
                          key={`${key}-q-${qIdx}`}
                          className="text-xs leading-relaxed text-[var(--text-primary)]/95"
                        >
                          <span className="font-semibold text-[var(--accent-amber-bright)]">
                            {resolveName(quote.speakerId)}:
                          </span>{' '}
                          “{quote.line}”
                        </p>
                      ))}
                    </div>
                  ) : null}

                  {/* Participants / Witnesses Footnote */}
                  {participants.length > 1 || witnesses.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                      {participants.length > 1 ? (
                        <span>
                          Involved:{' '}
                          {participants.map((id) => resolveName(id)).join(', ')}
                        </span>
                      ) : null}
                      {witnesses.length > 0 ? (
                        <span className="text-[var(--accent-amber-bright)]">
                          Overheard by:{' '}
                          {witnesses.map((id) => resolveName(id)).join(', ')}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
        <div ref={feedEndRef} aria-hidden="true" />
      </div>
    </section>
  );
}
