'use client';

import { useMemo, useState } from 'react';
import { getArchetypeAccentColor, getInitials } from './stage/SceneStage';

export interface CastRowAgent {
  id: string;
  name: string;
  archetype: string;
  status: 'active' | 'eliminated' | 'jury';
  eliminatedRound?: number | null;
  portraitKey?: string;
}

export interface CastRowProps {
  agents: readonly CastRowAgent[];
  immuneAgentId?: string | null;
  activeSpeakerId?: string | null;
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  className?: string;
}

/**
 * Compact dark-glass castaway roster overlay.
 * Docks as a vertical floating list on desktop and a horizontal scrollable strip on mobile.
 */
export function CastRow({
  agents,
  immuneAgentId,
  activeSpeakerId,
  selectedAgentId,
  onSelectAgent,
  className = '',
}: CastRowProps) {
  const [showEliminated, setShowEliminated] = useState(false);

  const { activeAgents, inactiveAgents } = useMemo(() => {
    const active: CastRowAgent[] = [];
    const inactive: CastRowAgent[] = [];
    for (const agent of agents) {
      if (agent.status === 'active') {
        active.push(agent);
      } else {
        inactive.push(agent);
      }
    }
    return { activeAgents: active, inactiveAgents: inactive };
  }, [agents]);

  const renderAgentItem = (
    agent: CastRowAgent,
    index: number,
    dimmed: boolean,
  ) => {
    const isImmune = Boolean(
      !dimmed && immuneAgentId && agent.id === immuneAgentId,
    );
    const isSpeaking = Boolean(
      !dimmed && activeSpeakerId && agent.id === activeSpeakerId,
    );
    const isSelected = selectedAgentId === agent.id;
    const accentColor = getArchetypeAccentColor(agent.archetype, index);
    const initials = getInitials(agent.name);

    return (
      <li key={agent.id} className="shrink-0 lg:shrink">
        <button
          type="button"
          onClick={() => onSelectAgent?.(agent.id)}
          aria-pressed={isSelected}
          aria-label={`${agent.name}, ${agent.archetype}${
            isImmune ? ', immune' : ''
          }${isSpeaking ? ', speaking' : ''}${
            agent.status === 'jury'
              ? ', jury member'
              : agent.status === 'eliminated'
                ? ', eliminated'
                : ''
          }`}
          className={[
            'group flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors',
            'min-h-[44px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]',
            dimmed ? 'opacity-60 hover:opacity-85' : 'opacity-100',
            isSelected
              ? 'border-[var(--accent-amber-bright)] bg-[rgba(229,154,56,0.16)]'
              : isSpeaking
                ? 'border-[var(--accent-amber)]/65 bg-[rgba(229,154,56,0.1)]'
                : 'border-transparent bg-white/[0.03] hover:border-[var(--border-strong)] hover:bg-white/[0.07]',
          ].join(' ')}
        >
          {/* Portrait / Initials Badge */}
          <span
            className={[
              'relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 bg-[rgba(14,19,25,0.92)] text-[11px] font-semibold text-[var(--text-primary)]',
              dimmed ? 'grayscale' : '',
            ].join(' ')}
            style={{ borderColor: accentColor }}
          >
            {initials}
            {isImmune ? (
              <span
                aria-hidden="true"
                title="Immune"
                className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border border-[#fff2d6]/80 bg-[var(--accent-amber)] text-[9px] font-bold text-[#14110b]"
              >
                ★
              </span>
            ) : null}
          </span>

          {/* Name & Archetype */}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {agent.name}
              </span>
              {isSpeaking ? (
                <span
                  aria-hidden="true"
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-amber-bright)]"
                />
              ) : null}
            </span>
            <span className="block truncate text-[11px] text-[var(--text-secondary)]">
              {agent.archetype}
              {agent.status === 'jury'
                ? ` • Jury${agent.eliminatedRound ? ` (R${agent.eliminatedRound})` : ''}`
                : agent.status === 'eliminated'
                  ? ` • Out${agent.eliminatedRound ? ` (R${agent.eliminatedRound})` : ''}`
                  : isImmune
                    ? ' • Immune'
                    : ''}
            </span>
          </span>
        </button>
      </li>
    );
  };

  return (
    <aside
      data-stage-ui="true"
      aria-label="Castaways"
      className={[
        'glass-panel rounded-2xl p-2.5 text-[var(--text-primary)]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
          Castaways
        </h2>
        <span className="rounded-full border border-[var(--border-subtle)] bg-white/5 px-2 py-0.5 font-mono text-[10px] tabular-nums text-[var(--accent-amber-bright)]">
          {activeAgents.length}/{agents.length}
        </span>
      </div>

      {/* Active Castaways */}
      <ul
        role="list"
        className="glass-scroll flex flex-row gap-1.5 overflow-x-auto pb-1 lg:max-h-[46dvh] lg:flex-col lg:overflow-x-visible lg:overflow-y-auto lg:pb-0"
      >
        {activeAgents.map((agent, index) => renderAgentItem(agent, index, false))}
      </ul>

      {/* Collapsible Eliminated / Jury Section */}
      {inactiveAgents.length > 0 ? (
        <div className="mt-2 border-t border-[var(--border-subtle)] pt-2">
          <button
            type="button"
            aria-expanded={showEliminated}
            onClick={() => setShowEliminated((prev) => !prev)}
            className="flex w-full items-center justify-between rounded-lg px-1.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-white/5 hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            <span>Out / Jury ({inactiveAgents.length})</span>
            <span aria-hidden="true">{showEliminated ? '▾' : '▸'}</span>
          </button>

          {showEliminated ? (
            <ul
              role="list"
              className="glass-scroll mt-1.5 flex flex-row gap-1.5 overflow-x-auto pb-1 lg:max-h-40 lg:flex-col lg:overflow-x-visible lg:overflow-y-auto lg:pb-0"
            >
              {inactiveAgents.map((agent, index) =>
                renderAgentItem(agent, activeAgents.length + index, true),
              )}
            </ul>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
