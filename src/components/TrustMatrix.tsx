'use client';

import { useId, useMemo, useState } from 'react';
import type { TrustEdge } from '@/engine/types';

export interface TrustMatrixAgent {
  id: string;
  name: string;
  archetype?: string;
  status: 'active' | 'eliminated' | 'jury';
}

export interface TrustMatrixProps {
  agents: readonly TrustMatrixAgent[];
  trustEdges: readonly TrustEdge[];
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  className?: string;
}

function shortLabel(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]!;
  return first.length > 8 ? `${first.slice(0, 7)}…` : first;
}

function formatTrustScore(score: number): string {
  if (score > 0) return `+${score}`;
  return String(score);
}

/**
 * Warm dark-glass heatmap color scale (`-100..+100`) — strictly warm ember/crimson,
 * neutral slate, and warm amber/gold-emerald (no purple).
 */
function getTrustCellStyle(score: number): {
  backgroundColor: string;
  borderColor: string;
  color: string;
} {
  const clamped = Math.max(-100, Math.min(100, Math.round(score)));

  if (clamped <= -15) {
    const intensity = Math.min(1, Math.abs(clamped) / 100);
    const alpha = (0.16 + intensity * 0.44).toFixed(3);
    return {
      backgroundColor: `rgba(190, 62, 34, ${alpha})`,
      borderColor: 'rgba(209, 94, 54, 0.36)',
      color: '#ffe1d2',
    };
  }

  if (clamped < 15) {
    return {
      backgroundColor: 'rgba(255, 248, 235, 0.035)',
      borderColor: 'rgba(255, 248, 235, 0.08)',
      color: 'var(--text-secondary)',
    };
  }

  if (clamped < 55) {
    const intensity = (clamped - 15) / 40;
    const alpha = (0.14 + intensity * 0.24).toFixed(3);
    return {
      backgroundColor: `rgba(229, 154, 56, ${alpha})`,
      borderColor: 'rgba(242, 180, 91, 0.36)',
      color: '#ffe8bc',
    };
  }

  const intensity = Math.min(1, (clamped - 55) / 45);
  const alpha = (0.24 + intensity * 0.3).toFixed(3);
  return {
    backgroundColor: `rgba(104, 166, 114, ${alpha})`,
    borderColor: 'rgba(146, 204, 154, 0.45)',
    color: '#e6f9e8',
  };
}

/**
 * Compact directed `-100..+100` trust heatmap table (`fromAgent -> toAgent`).
 * Uses semantic `<table>`, `<th scope="col|row">`, accessible cell `aria-label`s,
 * sticky row headers, and a keyboard-focusable horizontal scroll region for mobile.
 */
export function TrustMatrix({
  agents,
  trustEdges,
  selectedAgentId,
  onSelectAgent,
  className = '',
}: TrustMatrixProps) {
  const captionId = useId();
  const [activeOnly, setActiveOnly] = useState(false);

  const hasInactiveAgents = useMemo(
    () => agents.some((agent) => agent.status !== 'active'),
    [agents],
  );

  const displayedAgents = useMemo(() => {
    if (!activeOnly) return agents;
    return agents.filter((agent) => agent.status === 'active');
  }, [agents, activeOnly]);

  const scoreMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const edge of trustEdges) {
      map.set(`${edge.fromAgentId}\0${edge.toAgentId}`, edge.score);
    }
    return map;
  }, [trustEdges]);

  return (
    <div
      className={['flex flex-col gap-3', className].filter(Boolean).join(' ')}
    >
      {/* Legend & Active Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
          <span className="font-medium text-[var(--text-primary)]">
            Scale:
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-[#d15e36]/40 bg-[rgba(190,62,34,0.34)] px-2 py-0.5 font-mono text-[10px] text-[#ffe1d2]">
            -100 Distrust
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
            0 Neutral
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-[#f2b45b]/40 bg-[rgba(229,154,56,0.24)] px-2 py-0.5 font-mono text-[10px] text-[#ffe8bc]">
            +40 Ally
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-[#92cc9a]/45 bg-[rgba(104,166,114,0.34)] px-2 py-0.5 font-mono text-[10px] text-[#e6f9e8]">
            +100 Core Bond
          </span>
        </div>

        {hasInactiveAgents ? (
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={activeOnly}
              onChange={(event) => setActiveOnly(event.target.checked)}
              className="h-3.5 w-3.5 rounded border-[var(--border-strong)] bg-black/40 accent-[var(--accent-amber)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            />
            <span>Active cast only</span>
          </label>
        ) : null}
      </div>

      {/* Keyboard-scrollable responsive wrapper */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={captionId}
        className="glass-scroll max-w-full overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[rgba(11,16,21,0.88)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
      >
        <table className="w-full min-w-max border-separate border-spacing-0 text-xs">
          <caption id={captionId} className="sr-only">
            Directed trust matrix showing how much each row castaway trusts each
            column castaway from -100 to +100
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 top-0 z-20 border-b border-r border-[var(--border-subtle)] bg-[#0d1319] px-3 py-2.5 text-left font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                From ↓ / To →
              </th>
              {displayedAgents.map((target) => {
                const isSelected = selectedAgentId === target.id;
                return (
                  <th
                    key={`col-${target.id}`}
                    scope="col"
                    title={`${target.name}${target.status !== 'active' ? ` (${target.status})` : ''}`}
                    className={[
                      'sticky top-0 z-10 min-w-[3.6rem] border-b border-[var(--border-subtle)] bg-[#0d1319] px-2 py-2.5 text-center font-semibold transition-colors',
                      isSelected
                        ? 'text-[var(--accent-amber-bright)]'
                        : target.status === 'active'
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)]/70',
                    ].join(' ')}
                  >
                    <span className="block truncate">
                      {shortLabel(target.name)}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {displayedAgents.map((source) => {
              const isRowSelected = selectedAgentId === source.id;
              return (
                <tr key={`row-${source.id}`}>
                  <th
                    scope="row"
                    className={[
                      'sticky left-0 z-10 border-b border-r border-[var(--border-subtle)] bg-[#0d1319] px-3 py-2 text-left font-medium whitespace-nowrap',
                      isRowSelected
                        ? 'text-[var(--accent-amber-bright)]'
                        : source.status === 'active'
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)]/75',
                    ].join(' ')}
                  >
                    {onSelectAgent ? (
                      <button
                        type="button"
                        onClick={() => onSelectAgent(source.id)}
                        className="inline-flex items-center gap-1.5 text-left underline-offset-2 hover:text-[var(--accent-amber-bright)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
                      >
                        <span>{shortLabel(source.name)}</span>
                        {source.status !== 'active' ? (
                          <span className="font-mono text-[9px] uppercase text-[var(--text-secondary)]">
                            ({source.status === 'jury' ? 'J' : 'Out'})
                          </span>
                        ) : null}
                      </button>
                    ) : (
                      <span>{shortLabel(source.name)}</span>
                    )}
                  </th>

                  {displayedAgents.map((target) => {
                    if (source.id === target.id) {
                      return (
                        <td
                          key={`cell-${source.id}-${target.id}`}
                          aria-label={`${source.name} trust toward ${target.name}: self (not applicable)`}
                          className="border-b border-[var(--border-subtle)]/50 bg-black/35 p-1.5 text-center font-mono text-[11px] text-[var(--text-secondary)]/45"
                        >
                          —
                        </td>
                      );
                    }

                    const rawScore =
                      scoreMap.get(`${source.id}\0${target.id}`) ?? 0;
                    const score = Math.max(
                      -100,
                      Math.min(100, Math.round(rawScore)),
                    );
                    const formatted = formatTrustScore(score);
                    const cellStyle = getTrustCellStyle(score);

                    return (
                      <td
                        key={`cell-${source.id}-${target.id}`}
                        aria-label={`${source.name} trust toward ${target.name}: ${formatted}`}
                        title={`${source.name} → ${target.name}: ${formatted}`}
                        data-score={score}
                        className="border-b border-[var(--border-subtle)]/50 p-1 text-center"
                      >
                        <span
                          style={cellStyle}
                          className="inline-flex min-w-[2.75rem] items-center justify-center rounded-md border px-1.5 py-1 font-mono text-[11px] font-semibold tabular-nums"
                        >
                          {formatted}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
