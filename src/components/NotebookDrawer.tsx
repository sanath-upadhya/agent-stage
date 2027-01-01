'use client';

import { useMemo } from 'react';
import {
  NOTEBOOK_TOKEN_BUDGET,
  createEmptyNotebook,
  estimateNotebookTokens,
} from '@/engine/memory';
import type { AgentNotebook, LeverageCard } from '@/engine/types';
import { getArchetypeAccentColor, getInitials } from './stage/SceneStage';

export interface NotebookDrawerAgent {
  id: string;
  name: string;
  archetype: string;
  status: 'active' | 'eliminated' | 'jury';
  eliminatedRound?: number | null;
  strategyStyle?: string;
  catchphrase?: string;
}

export interface NotebookEntryInput {
  summary: AgentNotebook;
  tokenEstimate?: number;
  updatedRound?: number;
}

export interface NotebookDrawerProps {
  agent: NotebookDrawerAgent;
  agentIndex?: number;
  isImmune?: boolean;
  notebook?: NotebookEntryInput | AgentNotebook | null;
  cards: readonly LeverageCard[];
  maxTokens?: number;
  onOpenConfessional?: (agentId: string) => void;
  className?: string;
}

const CARD_KIND_GLYPHS: Record<string, string> = {
  idol: '◈',
  immunity: '★',
  extra_vote: '+1',
  block_vote: '⊘',
  clue: '⌘',
  alibi: '✓',
  blackmail: '✉',
  key: '⚷',
};

function isNotebookWrapper(
  value: NotebookEntryInput | AgentNotebook,
): value is NotebookEntryInput {
  return 'summary' in value && typeof value.summary === 'object';
}

/**
 * Displays a selected castaway's ~250-token O(1) structured notebook
 * (`goal`, `alliances[]`, `suspicions[]`, `recentFacts[]`, `nextMove`)
 * alongside a token-budget meter and their `LeverageCard` inventory.
 */
export function NotebookDrawer({
  agent,
  agentIndex = 0,
  isImmune = false,
  notebook,
  cards,
  maxTokens = NOTEBOOK_TOKEN_BUDGET,
  onOpenConfessional,
  className = '',
}: NotebookDrawerProps) {
  const { summary, tokenEstimate, updatedRound } = useMemo(() => {
    if (!notebook) {
      const empty = createEmptyNotebook();
      return {
        summary: empty,
        tokenEstimate: 0,
        updatedRound: null as number | null,
      };
    }
    if (isNotebookWrapper(notebook)) {
      return {
        summary: notebook.summary,
        tokenEstimate:
          notebook.tokenEstimate ?? estimateNotebookTokens(notebook.summary),
        updatedRound: notebook.updatedRound ?? null,
      };
    }
    return {
      summary: notebook,
      tokenEstimate: estimateNotebookTokens(notebook),
      updatedRound: null,
    };
  }, [notebook]);

  const ownedCards = useMemo(
    () => cards.filter((card) => card.ownerAgentId === agent.id),
    [cards, agent.id],
  );

  const safeBudget = maxTokens > 0 ? maxTokens : NOTEBOOK_TOKEN_BUDGET;
  const pct = Math.min(100, Math.max(0, Math.round((tokenEstimate / safeBudget) * 100)));
  const isNearCap = tokenEstimate / safeBudget >= 0.85;
  const accentColor = getArchetypeAccentColor(agent.archetype, agentIndex);
  const initials = getInitials(agent.name);

  return (
    <article
      aria-label={`${agent.name} notebook and leverage inventory`}
      data-testid="notebook-drawer"
      className={[
        'flex flex-col gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[rgba(13,18,24,0.82)] p-4 sm:p-5',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Agent Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
        <div className="flex items-center gap-3">
          <span
            className={[
              'relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 bg-[rgba(10,14,19,0.95)] text-xs font-bold text-[var(--text-primary)]',
              agent.status !== 'active' ? 'grayscale opacity-75' : '',
            ].join(' ')}
            style={{ borderColor: accentColor }}
          >
            {initials}
            {isImmune ? (
              <span
                aria-hidden="true"
                title="Immune"
                className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border border-[#fff2d6] bg-[var(--accent-amber)] text-[9px] font-bold text-[#14110b]"
              >
                ★
              </span>
            ) : null}
          </span>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-[var(--text-primary)]">
                {agent.name}
              </h3>
              <span className="rounded-full border border-[var(--border-subtle)] bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-amber-bright)]">
                {agent.archetype}
              </span>
              <span
                className={[
                  'rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider',
                  agent.status === 'active'
                    ? 'border-[#8fc294]/45 bg-[rgba(104,166,114,0.2)] text-[#dff7e2]'
                    : agent.status === 'jury'
                      ? 'border-[var(--accent-amber)]/50 bg-[rgba(229,154,56,0.16)] text-[#ffe3b0]'
                      : 'border-[var(--border-subtle)] bg-white/[0.04] text-[var(--text-secondary)]',
                ].join(' ')}
              >
                {agent.status === 'jury'
                  ? `Jury${agent.eliminatedRound ? ` • R${agent.eliminatedRound}` : ''}`
                  : agent.status === 'eliminated'
                    ? `Out${agent.eliminatedRound ? ` • R${agent.eliminatedRound}` : ''}`
                    : isImmune
                      ? 'Active • Immune'
                      : 'Active'}
              </span>
            </div>
            {agent.strategyStyle ? (
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                {agent.strategyStyle}
              </p>
            ) : null}
          </div>
        </div>

        {onOpenConfessional ? (
          <button
            type="button"
            onClick={() => onOpenConfessional(agent.id)}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-[var(--accent-ember)]/60 bg-[rgba(201,95,43,0.16)] px-3 py-1 text-xs font-medium text-[#ffd7be] transition-colors hover:bg-[rgba(201,95,43,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            <span
              aria-hidden="true"
              className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--accent-ember)]"
            />
            <span>Confessional</span>
          </button>
        ) : null}
      </div>

      {/* O(1) Token Budget Meter */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-black/25 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
            O(1) Notebook Memory
          </span>
          <div className="flex items-center gap-2 font-mono tabular-nums">
            {updatedRound !== null ? (
              <span className="text-[11px] text-[var(--text-secondary)]">
                Updated R{updatedRound}
              </span>
            ) : null}
            <span
              data-testid="notebook-token-meter-label"
              className={
                isNearCap
                  ? 'font-semibold text-[#ffb899]'
                  : 'font-semibold text-[var(--accent-amber-bright)]'
              }
            >
              {tokenEstimate} / {safeBudget} tokens
            </span>
          </div>
        </div>
        <div
          role="progressbar"
          aria-label={`${agent.name} notebook token usage`}
          aria-valuenow={tokenEstimate}
          aria-valuemin={0}
          aria-valuemax={safeBudget}
          className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
        >
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${pct}%`,
              backgroundColor: isNearCap
                ? 'var(--accent-ember)'
                : 'var(--accent-amber)',
            }}
          />
        </div>
      </div>

      {/* Goal & Next Move */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
            Season Goal
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-primary)]">
            {summary.goal || 'No explicit goal recorded.'}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--accent-amber)]/35 bg-[rgba(229,154,56,0.09)] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent-amber-bright)]">
            Next Tactical Move
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-primary)]">
            {summary.nextMove || 'Awaiting next scramble beat.'}
          </p>
        </div>
      </div>

      {/* Alliances & Suspicions */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.025] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#b9e5be]">
            Alliances ({summary.alliances.length})
          </p>
          {summary.alliances.length > 0 ? (
            <ul role="list" className="mt-2 space-y-1.5">
              {summary.alliances.map((item, idx) => (
                <li
                  key={`ally-${idx}`}
                  className="rounded-lg border border-[#8fc294]/25 bg-[rgba(104,166,114,0.12)] px-2.5 py-1.5 text-xs text-[#e6f9e8]"
                >
                  {item}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-[var(--text-secondary)]">
              No active alliances noted.
            </p>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.025] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#f5b79c]">
            Suspicions ({summary.suspicions.length})
          </p>
          {summary.suspicions.length > 0 ? (
            <ul role="list" className="mt-2 space-y-1.5">
              {summary.suspicions.map((item, idx) => (
                <li
                  key={`suspicion-${idx}`}
                  className="rounded-lg border border-[var(--accent-ember)]/30 bg-[rgba(201,95,43,0.12)] px-2.5 py-1.5 text-xs text-[#ffd9c7]"
                >
                  {item}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-[var(--text-secondary)]">
              No active suspicions logged.
            </p>
          )}
        </div>
      </div>

      {/* Recent Facts */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.025] p-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          Recent Facts ({summary.recentFacts.length})
        </p>
        {summary.recentFacts.length > 0 ? (
          <ul role="list" className="mt-2 space-y-1.5">
            {summary.recentFacts.map((fact, idx) => (
              <li
                key={`fact-${idx}`}
                className="flex items-start gap-2 text-xs leading-relaxed text-[var(--text-primary)]/95"
              >
                <span
                  aria-hidden="true"
                  className="mt-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-amber)]"
                />
                <span>{fact}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-[var(--text-secondary)]">
            No recent facts recorded yet.
          </p>
        )}
      </div>

      {/* LeverageCard Inventory */}
      <div className="border-t border-[var(--border-subtle)] pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-[0.15em] text-[var(--accent-amber)]">
            LeverageCard Inventory
          </h4>
          <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
            {
              ownedCards.filter(
                (c) => c.consumedAt === null && c.charges > 0,
              ).length
            }{' '}
            active / {ownedCards.length} total
          </span>
        </div>

        {ownedCards.length > 0 ? (
          <ul role="list" className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {ownedCards.map((card) => {
              const isConsumed = card.consumedAt !== null || card.charges <= 0;
              const glyph = CARD_KIND_GLYPHS[card.kind] ?? '◆';

              return (
                <li
                  key={card.id}
                  data-testid="leverage-card-item"
                  data-consumed={isConsumed ? 'true' : 'false'}
                  className={[
                    'flex flex-col justify-between gap-2 rounded-xl border p-3 transition-opacity',
                    isConsumed
                      ? 'border-[var(--border-subtle)] bg-black/25 opacity-60'
                      : 'border-[var(--accent-amber)]/45 bg-[rgba(28,22,14,0.7)]',
                  ].join(' ')}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--accent-amber)]/50 bg-[rgba(229,154,56,0.18)] font-mono text-xs font-bold text-[var(--accent-amber-bright)]"
                      >
                        {glyph}
                      </span>
                      <div>
                        <p className="text-xs font-semibold text-[var(--text-primary)]">
                          {card.label}
                        </p>
                        <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                          {card.kind.replace(/_/g, ' ')}
                        </p>
                      </div>
                    </div>

                    <span
                      className={[
                        'rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider',
                        card.visibility === 'secret'
                          ? 'border-[var(--accent-ember)]/60 bg-[rgba(201,95,43,0.2)] text-[#f7bfa3]'
                          : 'border-[var(--border-strong)] bg-white/10 text-[var(--text-primary)]',
                      ].join(' ')}
                    >
                      {card.visibility.toUpperCase()}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)]/70 pt-2 font-mono text-[10px]">
                    <span className="text-[var(--text-secondary)]">
                      Window: {card.triggerWindow}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="tabular-nums text-[var(--accent-amber-bright)]">
                        {card.charges}{' '}
                        {card.charges === 1 ? 'charge' : 'charges'}
                      </span>
                      <span
                        className={[
                          'rounded px-1.5 py-0.5 font-semibold uppercase',
                          isConsumed
                            ? 'bg-white/10 text-[var(--text-secondary)]'
                            : 'bg-[rgba(104,166,114,0.24)] text-[#dff7e2]',
                        ].join(' ')}
                      >
                        {isConsumed ? 'Consumed' : 'Ready'}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2.5 rounded-xl border border-dashed border-[var(--border-subtle)] bg-black/20 px-3 py-4 text-center text-xs text-[var(--text-secondary)]">
            No LeverageCards currently held by {agent.name}.
          </p>
        )}
      </div>
    </article>
  );
}
