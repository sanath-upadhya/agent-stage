'use client';

import {
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { CostBadge } from './CostBadge';

export type StageTabId = 'map' | 'whisper' | 'vote' | 'ledger';

export interface VoteFallbackItem {
  round: number;
  summary: string;
  tallyEntries: Array<{ name: string; count: number }>;
  eliminatedName?: string | null;
  isFinale?: boolean;
}

export interface LedgerFallbackSummary {
  activeAgents: number;
  totalAgents: number;
  notebookCount: number;
  activeCardsCount: number;
  eventCount: number;
  topTrustPairs: Array<{ from: string; to: string; score: number }>;
}

export interface AppShellProps {
  title: string;
  round: number;
  slot: 1 | 2 | 3;
  phaseLabel: string;
  status: 'setup' | 'running' | 'paused' | 'completed' | 'failed';
  immuneAgentName?: string | null;
  spentUsd: number;
  budgetUsd: number;
  providerLabel?: string;
  confessionalCount: number;
  isStepping?: boolean;
  isAutoPlaying?: boolean;
  connectionStatus?: 'live' | 'connecting' | 'reconnecting' | 'offline';
  onStepSlot: () => void;
  onStepRound: () => void;
  onToggleAutoPlay: () => void;
  onOpenConfessional?: () => void;
  onOpenRouterStatus?: () => void;
  activeTab?: StageTabId;
  onTabChange?: (tab: StageTabId) => void;
  mapSlot: ReactNode;
  whisperSlot: ReactNode;
  votePanelSlot?: ReactNode;
  ledgerPanelSlot?: ReactNode;
  voteFallback?: VoteFallbackItem | null;
  ledgerFallback?: LedgerFallbackSummary | null;
  alertBanner?: ReactNode;
  finaleBanner?: ReactNode;
  dialogsSlot?: ReactNode;
}

interface TabDef {
  id: StageTabId;
  label: string;
}

const CORE_TABS: readonly TabDef[] = [
  { id: 'map', label: 'Map' },
  { id: 'whisper', label: 'Whisper Chat' },
  { id: 'vote', label: 'Tribal Vote' },
  { id: 'ledger', label: 'Ledger' },
] as const;

function DefaultVotePanelFallback({
  voteFallback,
  round,
  slot,
}: {
  voteFallback?: VoteFallbackItem | null;
  round: number;
  slot: 1 | 2 | 3;
}) {
  return (
    <div className="glass-panel mx-auto flex h-full w-full max-w-3xl flex-col gap-4 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber)]">
            Tribal Council
          </p>
          <h2 className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
            Vote Tally & Status
          </h2>
        </div>
        <span className="rounded-full border border-[var(--border-subtle)] bg-white/5 px-3 py-1 font-mono text-xs text-[var(--text-secondary)]">
          Round {round} • Slot {slot}/3
        </span>
      </div>

      {voteFallback ? (
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-[var(--text-primary)]">
            {voteFallback.summary}
          </p>

          {voteFallback.tallyEntries.length > 0 ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[rgba(14,19,25,0.72)] p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                Round {voteFallback.round}{' '}
                {voteFallback.isFinale ? 'Jury Tally' : 'Ballot Tally'}
              </p>
              <ul role="list" className="mt-3 space-y-2">
                {voteFallback.tallyEntries.map((entry) => (
                  <li
                    key={entry.name}
                    className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-white/[0.03] px-3 py-2 text-sm"
                  >
                    <span className="font-medium text-[var(--text-primary)]">
                      {entry.name}
                    </span>
                    <span className="rounded-full bg-[rgba(229,154,56,0.18)] px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--accent-amber-bright)]">
                      {entry.count} {entry.count === 1 ? 'vote' : 'votes'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {voteFallback.eliminatedName ? (
            <p className="rounded-xl border border-[var(--accent-ember)]/50 bg-[rgba(201,95,43,0.16)] px-4 py-3 text-sm text-[#f7bfa3]">
              Eliminated:{' '}
              <strong className="font-semibold text-[var(--text-primary)]">
                {voteFallback.eliminatedName}
              </strong>
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            No Tribal Council ballots cast yet
          </p>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
            Advance to Slot 3 (Tribal Council) to watch idols play and ballots tally around the fire pit.
          </p>
        </div>
      )}
    </div>
  );
}

function DefaultLedgerPanelFallback({
  ledgerFallback,
}: {
  ledgerFallback?: LedgerFallbackSummary | null;
}) {
  return (
    <div className="glass-panel mx-auto flex h-full w-full max-w-3xl flex-col gap-4 rounded-2xl p-5 sm:p-6">
      <div className="border-b border-[var(--border-subtle)] pb-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber)]">
          Season Ledger
        </p>
        <h2 className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
          Notebooks, Trust & Leverage Snapshot
        </h2>
      </div>

      {ledgerFallback ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] p-3">
              <p className="text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                Active Cast
              </p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                {ledgerFallback.activeAgents}/{ledgerFallback.totalAgents}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] p-3">
              <p className="text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                Notebooks
              </p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                {ledgerFallback.notebookCount}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] p-3">
              <p className="text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                Active Cards
              </p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--accent-amber-bright)]">
                {ledgerFallback.activeCardsCount}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] p-3">
              <p className="text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                Events Logged
              </p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                {ledgerFallback.eventCount}
              </p>
            </div>
          </div>

          {ledgerFallback.topTrustPairs.length > 0 ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[rgba(14,19,25,0.72)] p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                Strongest Directed Trust Bonds
              </p>
              <ul role="list" className="mt-2.5 space-y-1.5">
                {ledgerFallback.topTrustPairs.map((pair) => (
                  <li
                    key={`${pair.from}-${pair.to}`}
                    className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-1.5 text-xs"
                  >
                    <span className="text-[var(--text-primary)]">
                      {pair.from} → {pair.to}
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-[var(--accent-amber-bright)]">
                      {pair.score > 0 ? `+${pair.score}` : pair.score}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            Ledger summary loading…
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Uniform theatrical dark-glass HUD shell shared across Modes A–E.
 * Provides the top control bar, 4 accessible tabs (`Map`, `Whisper Chat`,
 * `Tribal Vote`, `Ledger`), and clean slots for future inspector panels.
 */
export function AppShell({
  title,
  round,
  slot,
  phaseLabel,
  status,
  immuneAgentName,
  spentUsd,
  budgetUsd,
  providerLabel,
  confessionalCount,
  isStepping = false,
  isAutoPlaying = false,
  connectionStatus,
  onStepSlot,
  onStepRound,
  onToggleAutoPlay,
  onOpenConfessional,
  onOpenRouterStatus,
  activeTab: controlledTab,
  onTabChange,
  mapSlot,
  whisperSlot,
  votePanelSlot,
  ledgerPanelSlot,
  voteFallback,
  ledgerFallback,
  alertBanner,
  finaleBanner,
  dialogsSlot,
}: AppShellProps) {
  const idPrefix = useId();
  const [uncontrolledTab, setUncontrolledTab] = useState<StageTabId>('map');
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedTab = controlledTab ?? uncontrolledTab;

  const selectTab = (next: StageTabId) => {
    if (controlledTab === undefined) {
      setUncontrolledTab(next);
    }
    onTabChange?.(next);
  };

  const handleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % CORE_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + CORE_TABS.length) % CORE_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = CORE_TABS.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = CORE_TABS[nextIndex]!;
    selectTab(nextTab.id);
    const nextBtn = tabRefs.current[nextIndex];
    nextBtn?.focus();
    nextBtn?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
    });
  };

  const isCompleted = status === 'completed';

  return (
    <div className="relative flex h-dvh min-h-[100dvh] w-full flex-col overflow-hidden bg-[var(--surface-bg-deep)] text-[var(--text-primary)]">
      {/* Top Dark-Glass HUD Bar */}
      <header className="relative z-40 shrink-0 px-2.5 pt-2.5 sm:px-4 sm:pt-3">
        <div className="glass-panel flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl px-3 py-2 sm:px-4">
          {/* Left: Back Link + Cartridge Title + Round/Slot/Phase/Immunity */}
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-2.5">
            <Link
              href="/"
              aria-label="Back to season launcher"
              className="inline-flex min-h-[32px] items-center rounded-full border border-[var(--border-subtle)] bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-amber)]/65 hover:text-[var(--accent-amber-bright)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              ← Seasons
            </Link>

            <h1 className="truncate text-sm font-bold uppercase tracking-[0.12em] text-[var(--text-primary)] sm:text-base">
              {title}
            </h1>

            <span className="inline-flex items-center rounded-full border border-[var(--accent-amber)]/40 bg-[rgba(229,154,56,0.14)] px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--accent-amber-bright)]">
              Round {round} • Slot {slot}/3
            </span>

            <span className="hidden items-center rounded-full border border-[var(--border-subtle)] bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]/90 sm:inline-flex">
              {phaseLabel}
            </span>

            {immuneAgentName ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-amber-bright)]/55 bg-[rgba(229,154,56,0.18)] px-2.5 py-0.5 text-[11px] font-semibold text-[#ffe2ad]">
                <span aria-hidden="true">★</span>
                <span>{immuneAgentName}: Immune</span>
              </span>
            ) : null}

            {connectionStatus === 'reconnecting' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-ember)]/50 bg-[rgba(201,95,43,0.18)] px-2 py-0.5 text-[10px] font-medium text-[#f5b79c]">
                Reconnecting…
              </span>
            ) : null}
          </div>

          {/* Right: Simulation Controls + Confessional + CostBadge */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={onStepSlot}
              disabled={isStepping || isCompleted}
              className="inline-flex min-h-[32px] items-center rounded-full border border-[var(--accent-amber)]/70 bg-[var(--accent-amber)] px-3 py-1 text-xs font-semibold text-[#14110b] transition-colors hover:bg-[var(--accent-amber-bright)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              {isStepping ? 'Stepping…' : 'Step Slot'}
            </button>

            <button
              type="button"
              onClick={onStepRound}
              disabled={isStepping || isCompleted}
              className="inline-flex min-h-[32px] items-center rounded-full border border-[var(--border-strong)] bg-white/[0.06] px-3 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-amber)]/70 hover:text-[var(--accent-amber-bright)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              Step Round
            </button>

            <button
              type="button"
              onClick={onToggleAutoPlay}
              disabled={isCompleted}
              className={[
                'inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]',
                isAutoPlaying
                  ? 'border-[var(--accent-ember)]/75 bg-[rgba(201,95,43,0.24)] text-[#ffd5be] hover:bg-[rgba(201,95,43,0.34)]'
                  : 'border-[var(--border-strong)] bg-white/[0.06] text-[var(--text-primary)] hover:border-[var(--accent-amber)]/70 hover:text-[var(--accent-amber-bright)]',
              ].join(' ')}
            >
              <span aria-hidden="true">{isAutoPlaying ? '❚❚' : '▶'}</span>
              <span>{isAutoPlaying ? 'Pause' : 'Auto-Play'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenConfessional}
              aria-label={`Open Confessional Cam (${confessionalCount} cutaways)`}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-white/[0.05] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-ember)]/70 hover:text-[#ffd7be] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 rounded-full bg-[var(--accent-ember)]"
              />
              <span className="hidden md:inline">Confessional Cam</span>
              <span className="md:hidden">Cam</span>
              <span className="rounded-full bg-black/35 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--accent-amber-bright)]">
                {confessionalCount}
              </span>
            </button>

            <CostBadge
              spentUsd={spentUsd}
              budgetUsd={budgetUsd}
              providerLabel={providerLabel}
              onClick={onOpenRouterStatus}
              compact
            />
          </div>
        </div>

        {/* Optional Alert / Finale Banners */}
        {alertBanner ? <div className="mt-2">{alertBanner}</div> : null}
        {finaleBanner ? <div className="mt-2">{finaleBanner}</div> : null}
      </header>

      {/* Main Viewport & Tab Panels */}
      <main className="relative flex-1 overflow-hidden">
        {/* Panel 1: Map */}
        <section
          role="tabpanel"
          id={`${idPrefix}-panel-map`}
          aria-labelledby={`${idPrefix}-tab-map`}
          hidden={selectedTab !== 'map'}
          tabIndex={selectedTab === 'map' ? 0 : undefined}
          className="h-full w-full"
        >
          <div className="relative h-full w-full">{mapSlot}</div>
        </section>

        {/* Panel 2: Whisper Chat */}
        <section
          role="tabpanel"
          id={`${idPrefix}-panel-whisper`}
          aria-labelledby={`${idPrefix}-tab-whisper`}
          hidden={selectedTab !== 'whisper'}
          tabIndex={selectedTab === 'whisper' ? 0 : undefined}
          className="h-full w-full"
        >
          <div className="mx-auto h-full w-full max-w-4xl px-3 pb-20 pt-3 sm:px-6 sm:pb-24">
            {whisperSlot}
          </div>
        </section>

        {/* Panel 3: Tribal Vote */}
        <section
          role="tabpanel"
          id={`${idPrefix}-panel-vote`}
          aria-labelledby={`${idPrefix}-tab-vote`}
          hidden={selectedTab !== 'vote'}
          tabIndex={selectedTab === 'vote' ? 0 : undefined}
          className="h-full w-full"
        >
          <div className="glass-scroll h-full w-full overflow-y-auto px-3 pb-20 pt-3 sm:px-6 sm:pb-24">
            {votePanelSlot ?? (
              <DefaultVotePanelFallback
                voteFallback={voteFallback}
                round={round}
                slot={slot}
              />
            )}
          </div>
        </section>

        {/* Panel 4: Ledger */}
        <section
          role="tabpanel"
          id={`${idPrefix}-panel-ledger`}
          aria-labelledby={`${idPrefix}-tab-ledger`}
          hidden={selectedTab !== 'ledger'}
          tabIndex={selectedTab === 'ledger' ? 0 : undefined}
          className="h-full w-full"
        >
          <div className="glass-scroll h-full w-full overflow-y-auto px-3 pb-20 pt-3 sm:px-6 sm:pb-24">
            {ledgerPanelSlot ?? (
              <DefaultLedgerPanelFallback ledgerFallback={ledgerFallback} />
            )}
          </div>
        </section>
      </main>

      {/* Bottom 4-Tab Dock (Floating bottom-center on desktop, sticky responsive bar on mobile) */}
      <nav
        aria-label="Primary stage views"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-2.5 pb-2.5 sm:pb-4"
      >
        <div
          role="tablist"
          aria-label="Stage views"
          className="glass-panel pointer-events-auto flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-2xl px-1.5 py-1.5"
        >
          {CORE_TABS.map((tab, index) => {
            const isSelected = selectedTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`${idPrefix}-tab-${tab.id}`}
                aria-selected={isSelected}
                aria-controls={`${idPrefix}-panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => selectTab(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                className={[
                  'stage-tab shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold tracking-wide transition-colors sm:px-4 sm:text-sm',
                  'min-h-[38px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]',
                  isSelected
                    ? 'bg-[rgba(229,154,56,0.16)] text-[var(--accent-amber-bright)]'
                    : 'text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--text-primary)]',
                ].join(' ')}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {dialogsSlot}
    </div>
  );
}
