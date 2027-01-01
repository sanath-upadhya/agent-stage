'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CostBadge } from './CostBadge';
import {
  CreateSeasonDialog,
  type CartridgeSummary,
} from './CreateSeasonDialog';

export interface SeasonListItem {
  id: string;
  mode: 'A' | 'B' | 'C' | 'D' | 'E';
  cartridgeId: string;
  status: 'setup' | 'running' | 'paused' | 'completed' | 'failed';
  round: number;
  slot: 1 | 2 | 3;
  seed: number;
  spentUsd: number;
  budgetUsd: number;
  winnerId: string | null;
  createdAt: string;
  updatedAt: string;
}

const STATUS_STYLES: Record<SeasonListItem['status'], string> = {
  setup:
    'border-[var(--border-strong)] bg-white/5 text-[var(--text-secondary)]',
  running:
    'border-[var(--accent-amber)]/50 bg-[rgba(229,154,56,0.16)] text-[var(--accent-amber-bright)]',
  paused:
    'border-[var(--border-strong)] bg-[rgba(168,176,184,0.14)] text-[var(--text-primary)]',
  completed:
    'border-emerald-400/40 bg-emerald-500/15 text-emerald-200',
  failed:
    'border-[var(--accent-ember)]/60 bg-[rgba(201,95,43,0.2)] text-[#f5b79c]',
};

function formatWinner(winnerId: string): string {
  return winnerId
    .split(/[-_]/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function SeasonLauncher() {
  const [seasons, setSeasons] = useState<SeasonListItem[]>([]);
  const [cartridges, setCartridges] = useState<CartridgeSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const fetchLauncherData = useCallback(async () => {
    const [seasonsRes, cartridgesRes] = await Promise.all([
      fetch('/api/seasons'),
      fetch('/api/cartridges'),
    ]);

    if (!seasonsRes.ok) {
      throw new Error(`Failed to load seasons (${seasonsRes.status}).`);
    }

    const seasonsData = (await seasonsRes.json()) as {
      seasons?: SeasonListItem[];
    };
    const nextSeasons = Array.isArray(seasonsData.seasons)
      ? seasonsData.seasons
      : [];

    let nextCartridges: CartridgeSummary[] | null = null;
    if (cartridgesRes.ok) {
      const cartridgesData = (await cartridgesRes.json()) as {
        cartridges?: CartridgeSummary[];
      };
      nextCartridges = Array.isArray(cartridgesData.cartridges)
        ? cartridgesData.cartridges
        : [];
    }

    return { nextSeasons, nextCartridges };
  }, []);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const { nextSeasons, nextCartridges } = await fetchLauncherData();
      setSeasons(nextSeasons);
      if (nextCartridges !== null) {
        setCartridges(nextCartridges);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to reach the agent-stage API.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [fetchLauncherData]);

  useEffect(() => {
    let cancelled = false;

    fetchLauncherData()
      .then(({ nextSeasons, nextCartridges }) => {
        if (cancelled) return;
        setSeasons(nextSeasons);
        if (nextCartridges !== null) {
          setCartridges(nextCartridges);
        }
        setErrorMessage(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Unable to reach the agent-stage API.',
        );
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fetchLauncherData]);

  const cartridgeMap = useMemo(() => {
    const map = new Map<string, CartridgeSummary>();
    for (const cartridge of cartridges) {
      map.set(cartridge.id, cartridge);
    }
    return map;
  }, [cartridges]);

  const totals = useMemo(() => {
    return seasons.reduce(
      (acc, season) => ({
        spentUsd: acc.spentUsd + (Number(season.spentUsd) || 0),
        budgetUsd: acc.budgetUsd + (Number(season.budgetUsd) || 0),
      }),
      { spentUsd: 0, budgetUsd: 0 },
    );
  }, [seasons]);

  const activeCount = useMemo(
    () =>
      seasons.filter(
        (season) => season.status === 'running' || season.status === 'paused',
      ).length,
    [seasons],
  );
  const completedCount = useMemo(
    () => seasons.filter((season) => season.status === 'completed').length,
    [seasons],
  );

  return (
    <div className="relative min-h-screen overflow-x-clip bg-[var(--surface-bg-deep)] text-[var(--text-primary)]">
      {/* Atmospheric camp-day backdrop softly dimmed behind dark-glass HUD */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url('/design/camp-day.jpg')" }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(12,17,22,0.72) 0%, rgba(12,17,22,0.82) 45%, rgba(11,16,20,0.94) 100%)',
        }}
      />

      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-6xl flex-col px-4 pb-16 pt-5 sm:px-6 lg:px-8">
        <header className="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl px-4 py-3 sm:px-5">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--accent-amber)]/40 bg-[rgba(229,154,56,0.16)] text-sm font-bold text-[var(--accent-amber-bright)]"
            >
              AS
            </span>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                agent-stage
              </h1>
              <p className="text-xs text-[var(--text-secondary)]">
                Social AI Simulation Stage
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <CostBadge
              spentUsd={totals.spentUsd}
              budgetUsd={totals.budgetUsd}
              providerLabel="Total"
            />
            <button
              type="button"
              onClick={() => setIsDialogOpen(true)}
              className="rounded-full bg-[var(--accent-amber)] px-4 py-2 text-sm font-semibold text-[#15110b] shadow-lg shadow-[var(--accent-amber)]/20 transition-colors hover:bg-[var(--accent-amber-bright)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              + New Season
            </button>
          </div>
        </header>

        <main className="mt-8 flex flex-1 flex-col gap-8">
          <section className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--accent-amber)]">
                Mode A • Outwit Island
              </p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
                Season Launcher
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-[var(--text-secondary)]">
                Run autonomous multi-agent survival seasons with off-screen
                scrambles, hidden idols, and budget-guarded LLM routing.
              </p>
            </div>
            {seasons.length > 0 ? (
              <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
                <span>
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {activeCount}
                  </strong>{' '}
                  active
                </span>
                <span>
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {completedCount}
                  </strong>{' '}
                  completed
                </span>
              </div>
            ) : null}
          </section>

          {errorMessage ? (
            <div
              role="alert"
              className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl border-[var(--accent-ember)]/60 bg-[rgba(48,22,14,0.78)] px-5 py-4 text-sm"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => void loadData()}
                className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-amber)]"
              >
                Retry
              </button>
            </div>
          ) : null}

          <section aria-label="Active and completed seasons">
            {isLoading ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="glass-panel h-48 animate-pulse rounded-2xl p-5"
                  />
                ))}
              </div>
            ) : seasons.length === 0 ? (
              <div className="glass-panel flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber)]">
                  The torches are unlit
                </p>
                <h3 className="mt-2 text-xl font-semibold text-[var(--text-primary)]">
                  Launch your first Outwit Island season
                </h3>
                <p className="mt-2 max-w-md text-sm text-[var(--text-secondary)]">
                  Start a deterministic MockBrain run at zero cost or let the
                  Auto Router cascade through live LLMs under a strict budget
                  cap.
                </p>
                <button
                  type="button"
                  onClick={() => setIsDialogOpen(true)}
                  className="mt-6 rounded-full bg-[var(--accent-amber)] px-5 py-2.5 text-sm font-semibold text-[#15110b] transition-colors hover:bg-[var(--accent-amber-bright)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
                >
                  + New Season
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {seasons.map((season) => {
                  const cartridge = cartridgeMap.get(season.cartridgeId);
                  const title = cartridge?.title ?? season.cartridgeId;
                  return (
                    <article
                      key={season.id}
                      className="glass-panel flex flex-col justify-between gap-4 rounded-2xl p-5 transition-colors hover:border-[var(--accent-amber)]/45"
                    >
                      <div className="flex flex-col gap-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
                              {title}
                            </h3>
                            <p className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                              {season.id}
                            </p>
                          </div>
                          <span
                            className={[
                              'rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize',
                              STATUS_STYLES[season.status],
                            ].join(' ')}
                          >
                            {season.status}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
                          <span className="tabular-nums text-[var(--text-primary)]">
                            Round {season.round} • Slot {season.slot}/3
                          </span>
                          <span aria-hidden="true">•</span>
                          <span className="tabular-nums">
                            Seed {season.seed}
                          </span>
                        </div>

                        {season.status === 'completed' && season.winnerId ? (
                          <div className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[var(--accent-amber)]/40 bg-[rgba(229,154,56,0.14)] px-2.5 py-1 text-xs font-medium text-[var(--accent-amber-bright)]">
                            <span>Winner: {formatWinner(season.winnerId)}</span>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3.5">
                        <CostBadge
                          spentUsd={season.spentUsd}
                          budgetUsd={season.budgetUsd}
                          compact
                        />
                        <Link
                          href={`/seasons/${season.id}`}
                          className="inline-flex shrink-0 items-center rounded-lg border border-[var(--border-strong)] bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-amber)] hover:text-[var(--accent-amber-bright)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
                        >
                          {season.status === 'completed'
                            ? 'View Replay'
                            : 'Open Stage'}
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </main>

        <footer className="mt-10 flex items-center justify-between border-t border-[var(--border-subtle)] pt-4 text-xs text-[var(--text-secondary)]">
          <span>Dark-glass theater • Budget-guarded multi-agent engine</span>
          <a
            href="/api/health"
            className="text-[var(--accent-amber)] underline-offset-4 hover:text-[var(--accent-amber-bright)] hover:underline"
          >
            System Health
          </a>
        </footer>
      </div>

      <CreateSeasonDialog
        open={isDialogOpen}
        onClose={() => setIsDialogOpen(false)}
        cartridges={cartridges}
      />
    </div>
  );
}
