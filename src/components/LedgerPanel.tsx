'use client';

import { useId, useMemo, useState } from 'react';
import type {
  EngineEvent,
  EventKind,
  LeverageCard,
  TrustEdge,
  VisibilityZone,
} from '@/engine/types';
import { getArchetypeAccentColor, getInitials } from './stage/SceneStage';
import {
  NotebookDrawer,
  type NotebookDrawerAgent,
  type NotebookEntryInput,
} from './NotebookDrawer';
import { TrustMatrix } from './TrustMatrix';

export type LedgerSectionView = 'all' | 'notebooks' | 'trust' | 'log';

export interface LedgerPanelProps {
  agents: readonly NotebookDrawerAgent[];
  notebooks: Readonly<Record<string, NotebookEntryInput>>;
  trustEdges: readonly TrustEdge[];
  cards: readonly LeverageCard[];
  events: readonly EngineEvent[];
  immuneAgentId?: string | null;
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  onOpenConfessional?: (agentId: string) => void;
  className?: string;
}

const SECTION_FILTERS: ReadonlyArray<{
  id: LedgerSectionView;
  label: string;
}> = [
  { id: 'all', label: 'All Sections' },
  { id: 'notebooks', label: 'Notebooks & Cards' },
  { id: 'trust', label: 'Trust Matrix' },
  { id: 'log', label: 'Game Log' },
];

const ZONE_BADGE_CLASSES: Record<VisibilityZone, string> = {
  public:
    'border-[var(--border-strong)] bg-white/10 text-[var(--text-primary)]',
  witnessed:
    'border-[var(--accent-amber)]/55 bg-[rgba(229,154,56,0.16)] text-[var(--accent-amber-bright)]',
  secret:
    'border-[var(--accent-ember)]/60 bg-[rgba(201,95,43,0.2)] text-[#f7bfa3]',
};

const EVENT_KIND_OPTIONS: ReadonlyArray<'all' | EventKind> = [
  'all',
  'narrative',
  'scramble',
  'vote',
  'elimination',
  'card',
  'cutaway',
  'system',
];

function summarizeEventPayload(
  event: EngineEvent,
  resolveName: (id: string | null | undefined) => string,
): string {
  const { payload } = event;
  if (typeof payload.summary === 'string' && payload.summary.trim().length > 0) {
    return payload.summary.trim();
  }
  if (typeof payload.line === 'string' && payload.line.trim().length > 0) {
    return `“${payload.line.trim()}”`;
  }
  if (
    typeof payload.clueText === 'string' &&
    payload.clueText.trim().length > 0
  ) {
    return payload.clueText.trim();
  }
  if (Array.isArray(payload.quotes) && payload.quotes.length > 0) {
    const first = payload.quotes[0] as Record<string, unknown>;
    if (typeof first?.speakerId === 'string' && typeof first?.line === 'string') {
      return `${resolveName(first.speakerId)}: “${first.line}”`;
    }
  }
  const compact = JSON.stringify(payload);
  return compact.length > 140 ? `${compact.slice(0, 137)}…` : compact;
}

/**
 * Tab 4 (`Ledger`): Unified dramatic-irony inspector housing:
 * 1. Agent Notebooks & LeverageCards (`<NotebookDrawer />`)
 * 2. Directed Trust Matrix Heatmap (`<TrustMatrix />`)
 * 3. Filterable Chronological Game Log
 */
export function LedgerPanel({
  agents,
  notebooks,
  trustEdges,
  cards,
  events,
  immuneAgentId,
  selectedAgentId: controlledAgentId,
  onSelectAgent,
  onOpenConfessional,
  className = '',
}: LedgerPanelProps) {
  const zoneFilterId = useId();
  const kindFilterId = useId();
  const logCaptionId = useId();

  const [sectionView, setSectionView] = useState<LedgerSectionView>('all');
  const [uncontrolledAgentId, setUncontrolledAgentId] = useState<string | null>(
    null,
  );
  const [logZoneFilter, setLogZoneFilter] = useState<'all' | VisibilityZone>(
    'all',
  );
  const [logKindFilter, setLogKindFilter] = useState<'all' | EventKind>('all');

  const fallbackAgent = useMemo(
    () =>
      agents.find((agent) => agent.status === 'active') ?? agents[0] ?? null,
    [agents],
  );

  const requestedAgentId = controlledAgentId ?? uncontrolledAgentId;
  const activeAgent = useMemo(() => {
    if (requestedAgentId) {
      const matched = agents.find((a) => a.id === requestedAgentId);
      if (matched) return matched;
    }
    return fallbackAgent;
  }, [agents, requestedAgentId, fallbackAgent]);

  const activeAgentIndex = useMemo(
    () =>
      activeAgent
        ? Math.max(
            0,
            agents.findIndex((a) => a.id === activeAgent.id),
          )
        : 0,
    [agents, activeAgent],
  );

  const handleSelectAgent = (agentId: string) => {
    if (controlledAgentId === undefined) {
      setUncontrolledAgentId(agentId);
    }
    onSelectAgent?.(agentId);
  };

  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const agent of agents) {
      map.set(agent.id, agent.name);
    }
    return map;
  }, [agents]);

  const resolveName = (id: string | null | undefined): string => {
    if (!id) return 'System';
    return nameById.get(id) ?? id;
  };

  const activeCardCountByAgent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const card of cards) {
      if (card.consumedAt === null && card.charges > 0) {
        counts.set(
          card.ownerAgentId,
          (counts.get(card.ownerAgentId) ?? 0) + 1,
        );
      }
    }
    return counts;
  }, [cards]);

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (logZoneFilter !== 'all' && ev.zone !== logZoneFilter) {
        return false;
      }
      if (logKindFilter !== 'all' && ev.kind !== logKindFilter) {
        return false;
      }
      return true;
    });
  }, [events, logZoneFilter, logKindFilter]);

  const showNotebooks = sectionView === 'all' || sectionView === 'notebooks';
  const showTrust = sectionView === 'all' || sectionView === 'trust';
  const showLog = sectionView === 'all' || sectionView === 'log';

  return (
    <div
      className={[
        'mx-auto flex w-full max-w-6xl flex-col gap-5',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Top Header & Sub-Section View Toggles */}
      <div className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3.5 sm:px-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber)]">
            Omniscient Spectator Ledger
          </p>
          <h2 className="mt-0.5 text-lg font-semibold text-[var(--text-primary)]">
            Notebooks, Directed Trust & Chronological Log
          </h2>
        </div>

        <div
          role="group"
          aria-label="Ledger sub-sections"
          className="flex flex-wrap items-center gap-1.5"
        >
          {SECTION_FILTERS.map((item) => {
            const isSelected = sectionView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSectionView(item.id)}
                className={[
                  'min-h-[32px] rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]',
                  isSelected
                    ? 'border-[var(--accent-amber)] bg-[rgba(229,154,56,0.2)] text-[var(--accent-amber-bright)]'
                    : 'border-[var(--border-subtle)] bg-white/[0.03] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]',
                ].join(' ')}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sub-Section 1: Agent Notebooks & LeverageCards */}
      {showNotebooks ? (
        <section
          aria-label="Agent Notebooks and Cards"
          className="glass-panel flex flex-col gap-4 rounded-2xl p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-[var(--accent-amber)]">
                Agent Notebooks & LeverageCards
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Select any castaway to inspect their bounded ~250-token O(1)
                memory and held cards.
              </p>
            </div>
          </div>

          {/* Agent Selector Strip */}
          <div
            role="group"
            aria-label="Select castaway notebook"
            className="glass-scroll flex flex-nowrap gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible"
          >
            {agents.map((agent, index) => {
              const isSelected = activeAgent?.id === agent.id;
              const accent = getArchetypeAccentColor(agent.archetype, index);
              const heldCount = activeCardCountByAgent.get(agent.id) ?? 0;

              return (
                <button
                  key={agent.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectAgent(agent.id)}
                  className={[
                    'inline-flex min-h-[38px] shrink-0 items-center gap-2 rounded-xl border px-3 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]',
                    agent.status !== 'active' && !isSelected
                      ? 'opacity-65 hover:opacity-90'
                      : '',
                    isSelected
                      ? 'border-[var(--accent-amber-bright)] bg-[rgba(229,154,56,0.18)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-white/[0.03] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <span
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full border bg-[rgba(12,17,22,0.95)] text-[10px] font-bold text-[var(--text-primary)]"
                    style={{ borderColor: accent }}
                  >
                    {getInitials(agent.name)}
                  </span>
                  <span className="font-semibold">{agent.name}</span>
                  {heldCount > 0 ? (
                    <span
                      title={`${heldCount} active LeverageCard${heldCount === 1 ? '' : 's'}`}
                      className="rounded-full bg-[rgba(229,154,56,0.22)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--accent-amber-bright)]"
                    >
                      ◆{heldCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {activeAgent ? (
            <NotebookDrawer
              agent={activeAgent}
              agentIndex={activeAgentIndex}
              isImmune={Boolean(
                immuneAgentId && activeAgent.id === immuneAgentId,
              )}
              notebook={notebooks[activeAgent.id] ?? null}
              cards={cards}
              onOpenConfessional={onOpenConfessional}
            />
          ) : null}
        </section>
      ) : null}

      {/* Sub-Section 2: Directed Trust Matrix */}
      {showTrust ? (
        <section
          aria-label="Directed Trust Matrix"
          className="glass-panel flex flex-col gap-3.5 rounded-2xl p-4 sm:p-5"
        >
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-[var(--accent-amber)]">
              Directed Trust Matrix (-100 to +100)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Asymmetric interpersonal trust scores — row castaway’s attitude
              toward column castaway.
            </p>
          </div>

          <TrustMatrix
            agents={agents}
            trustEdges={trustEdges}
            selectedAgentId={activeAgent?.id ?? null}
            onSelectAgent={handleSelectAgent}
          />
        </section>
      ) : null}

      {/* Sub-Section 3: Chronological Game Log */}
      {showLog ? (
        <section
          aria-label="Game Log"
          className="glass-panel flex flex-col gap-3.5 rounded-2xl p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-[var(--accent-amber)]">
                Chronological Game Log ({filteredEvents.length}/{events.length})
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Every persisted engine event with visibility zone, round/slot
                stamp, and payload details.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor={zoneFilterId}
                  className="text-xs text-[var(--text-secondary)]"
                >
                  Zone
                </label>
                <select
                  id={zoneFilterId}
                  value={logZoneFilter}
                  onChange={(e) =>
                    setLogZoneFilter(e.target.value as 'all' | VisibilityZone)
                  }
                  className="min-h-[32px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg-deep)] px-2.5 py-1 text-xs text-[var(--text-primary)] focus:border-[var(--accent-amber)] focus:outline-none"
                >
                  <option value="all">All Zones</option>
                  <option value="public">Public</option>
                  <option value="witnessed">Witnessed</option>
                  <option value="secret">Secret</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <label
                  htmlFor={kindFilterId}
                  className="text-xs text-[var(--text-secondary)]"
                >
                  Kind
                </label>
                <select
                  id={kindFilterId}
                  value={logKindFilter}
                  onChange={(e) =>
                    setLogKindFilter(e.target.value as 'all' | EventKind)
                  }
                  className="min-h-[32px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg-deep)] px-2.5 py-1 text-xs text-[var(--text-primary)] focus:border-[var(--accent-amber)] focus:outline-none"
                >
                  {EVENT_KIND_OPTIONS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind === 'all' ? 'All Kinds' : kind}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby={logCaptionId}
            className="glass-scroll max-h-[26rem] overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[rgba(11,16,21,0.85)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            <table className="w-full min-w-[38rem] border-separate border-spacing-0 text-left text-xs">
              <caption id={logCaptionId} className="sr-only">
                Chronological season event log filtered by zone and event kind
              </caption>
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[#0d1319] px-3 py-2.5 font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)]"
                  >
                    #
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[#0d1319] px-3 py-2.5 font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)]"
                  >
                    Stamp
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[#0d1319] px-3 py-2.5 font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)]"
                  >
                    Zone
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[#0d1319] px-3 py-2.5 font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)]"
                  >
                    Kind / Actor
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[#0d1319] px-3 py-2.5 font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)]"
                  >
                    Payload Summary
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredEvents.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-8 text-center text-xs text-[var(--text-secondary)]"
                    >
                      No events match the active zone/kind filters.
                    </td>
                  </tr>
                ) : (
                  filteredEvents.map((ev, index) => {
                    const seqLabel = ev.seq ?? index + 1;
                    const summaryText = summarizeEventPayload(ev, resolveName);
                    return (
                      <tr
                        key={`log-${seqLabel}-${ev.round}-${ev.slot}-${index}`}
                        data-testid="game-log-row"
                        className="hover:bg-white/[0.025]"
                      >
                        <td className="border-b border-[var(--border-subtle)]/50 px-3 py-2 align-top font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                          {seqLabel}
                        </td>
                        <td className="border-b border-[var(--border-subtle)]/50 px-3 py-2 align-top font-mono text-[11px] whitespace-nowrap tabular-nums text-[var(--accent-amber-bright)]">
                          R{ev.round} • S{ev.slot}
                        </td>
                        <td className="border-b border-[var(--border-subtle)]/50 px-3 py-2 align-top">
                          <span
                            className={[
                              'inline-block rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider',
                              ZONE_BADGE_CLASSES[ev.zone],
                            ].join(' ')}
                          >
                            {ev.zone}
                          </span>
                        </td>
                        <td className="border-b border-[var(--border-subtle)]/50 px-3 py-2 align-top whitespace-nowrap">
                          <span className="font-mono text-[11px] uppercase text-[var(--text-secondary)]">
                            {ev.kind}
                          </span>
                          <span className="mx-1 text-[var(--text-secondary)]/50">
                            •
                          </span>
                          <span className="font-medium text-[var(--text-primary)]">
                            {resolveName(ev.actorId)}
                          </span>
                        </td>
                        <td className="border-b border-[var(--border-subtle)]/50 px-3 py-2 align-top text-[var(--text-primary)]/95">
                          <p className="leading-relaxed">{summaryText}</p>
                          <details className="mt-1">
                            <summary className="cursor-pointer font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--accent-amber-bright)]">
                              Raw payload
                            </summary>
                            <pre className="glass-scroll mt-1 max-w-xl overflow-x-auto rounded-lg bg-black/45 p-2 font-mono text-[10px] text-[var(--text-secondary)]">
                              {JSON.stringify(ev.payload, null, 2)}
                            </pre>
                          </details>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
