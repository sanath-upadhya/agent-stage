'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { EngineEvent } from '@/engine/types';
import { getArchetypeAccentColor, getInitials } from './stage/SceneStage';

export interface ConfessionalAgent {
  id: string;
  name: string;
  archetype: string;
  status: 'active' | 'eliminated' | 'jury';
  eliminatedRound?: number | null;
  portraitKey?: string;
}

export interface ConfessionalDialogProps {
  open: boolean;
  onClose: () => void;
  events: readonly EngineEvent[];
  agents: readonly ConfessionalAgent[];
  initialAgentId?: string | null;
}

interface CutawayEntry {
  event: EngineEvent;
  actorId: string | null;
  line: string;
  mood: string | null;
}

/**
 * Native HTML `<dialog>` modal styled as the Confessional / Cutaway Cam.
 * Supports `.showModal()`, `Escape` / `cancel`, and light-dismiss backdrop clicks.
 */
export function ConfessionalDialog({
  open,
  onClose,
  events,
  agents,
  initialAgentId = null,
}: ConfessionalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const cutaways: CutawayEntry[] = useMemo(() => {
    const items: CutawayEntry[] = [];
    for (const ev of events) {
      if (ev.kind !== 'cutaway') continue;
      const line =
        typeof ev.payload.line === 'string' && ev.payload.line.trim().length > 0
          ? ev.payload.line.trim()
          : typeof ev.payload.summary === 'string'
            ? ev.payload.summary.trim()
            : '';
      if (!line) continue;
      const mood =
        typeof ev.payload.mood === 'string' && ev.payload.mood.trim().length > 0
          ? ev.payload.mood.trim()
          : null;
      items.push({
        event: ev,
        actorId: ev.actorId,
        line,
        mood,
      });
    }
    return items;
  }, [events]);

  const agentById = useMemo(() => {
    const map = new Map<string, { agent: ConfessionalAgent; index: number }>();
    agents.forEach((agent, index) => {
      map.set(agent.id, { agent, index });
    });
    return map;
  }, [agents]);

  const latestCutawayIndexByAgent = useMemo(() => {
    const map = new Map<string, number>();
    cutaways.forEach((entry, index) => {
      if (entry.actorId) {
        map.set(entry.actorId, index);
      }
    });
    return map;
  }, [cutaways]);

  const defaultIndex = useMemo(() => {
    if (cutaways.length === 0) return 0;
    if (initialAgentId) {
      const targetIdx = latestCutawayIndexByAgent.get(initialAgentId);
      if (targetIdx !== undefined) {
        return targetIdx;
      }
    }
    return cutaways.length - 1;
  }, [cutaways.length, initialAgentId, latestCutawayIndexByAgent]);

  const sessionKey = `${open ? '1' : '0'}:${initialAgentId ?? ''}:${cutaways.length}`;
  const [navState, setNavState] = useState<{ key: string; index: number }>({
    key: '',
    index: 0,
  });

  const activeIndex =
    cutaways.length === 0
      ? 0
      : navState.key === sessionKey
        ? Math.min(Math.max(0, navState.index), cutaways.length - 1)
        : defaultIndex;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [open]);

  // Progressive-enhancement fallback for light-dismiss when native closedBy is unavailable (e.g. Safari, jsdom).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (
      typeof HTMLDialogElement !== 'undefined' &&
      'closedBy' in HTMLDialogElement.prototype
    ) {
      return;
    }

    let pressedOutside = false;
    const isOutside = (clientX: number, clientY: number) => {
      const rect = dialog.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        return true;
      }
      return (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside =
        event.target === dialog && isOutside(event.clientX, event.clientY);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (
        pressedOutside &&
        event.target === dialog &&
        isOutside(event.clientX, event.clientY) &&
        dialog.open
      ) {
        dialog.close();
      }
      pressedOutside = false;
    };
    const handleClick = (event: MouseEvent) => {
      if (
        event.target === dialog &&
        isOutside(event.clientX, event.clientY) &&
        dialog.open
      ) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    dialog.addEventListener('click', handleClick);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
      dialog.removeEventListener('click', handleClick);
    };
  }, []);

  const requestClose = () => {
    const dialog = dialogRef.current;
    if (dialog && dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    } else {
      onClose();
    }
  };

  const handleNativeClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (open) {
      onClose();
    }
  };

  const currentCutaway = cutaways[activeIndex] ?? null;
  const speakerRecord = currentCutaway?.actorId
    ? agentById.get(currentCutaway.actorId)
    : undefined;
  const speaker = speakerRecord?.agent ?? null;
  const speakerName = speaker?.name ?? currentCutaway?.actorId ?? 'Castaway';
  const accentColor = speaker
    ? getArchetypeAccentColor(speaker.archetype, speakerRecord?.index ?? 0)
    : 'var(--accent-amber)';

  const goToIndex = (index: number) => {
    setNavState({
      key: sessionKey,
      index: Math.min(Math.max(0, index), Math.max(0, cutaways.length - 1)),
    });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleNativeClose}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="stage-dialog glass-panel m-auto w-[min(94vw,36rem)] rounded-2xl p-0 text-[var(--text-primary)] open:block"
    >
      <div className="relative flex flex-col gap-4 p-5 sm:p-6">
        {/* Top Viewfinder Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
          <div className="flex items-center gap-2.5">
            <span
              data-testid="confessional-rec-badge"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#e05235]/70 bg-[rgba(88,22,12,0.78)] px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffd4c4]"
            >
              <span
                aria-hidden="true"
                className="stage-rec-dot inline-block h-2 w-2 rounded-full bg-[#ff5a36]"
              />
              <span>REC</span>
            </span>

            <h1
              id={titleId}
              className="text-base font-bold uppercase tracking-[0.12em] text-[var(--text-primary)] sm:text-lg"
            >
              Confessional Cam
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {currentCutaway ? (
              <span className="rounded-full border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1 font-mono text-xs tabular-nums text-[var(--accent-amber-bright)]">
                R{currentCutaway.event.round} • S{currentCutaway.event.slot}/3
              </span>
            ) : null}

            <button
              type="button"
              onClick={requestClose}
              aria-label="Close Confessional Cam"
              autoFocus
              className="min-h-[32px] rounded-xl border border-[var(--border-subtle)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              Close
            </button>
          </div>
        </div>

        {/* Castaway Quick-Jump Strip */}
        {cutaways.length > 0 && agents.length > 0 ? (
          <div
            role="group"
            aria-label="Jump to castaway confessional"
            className="glass-scroll flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1"
          >
            {agents.map((agent) => {
              const latestIdx = latestCutawayIndexByAgent.get(agent.id);
              const hasCutaway = latestIdx !== undefined;
              const isCurrentSpeaker = currentCutaway?.actorId === agent.id;
              return (
                <button
                  key={agent.id}
                  type="button"
                  disabled={!hasCutaway}
                  aria-pressed={isCurrentSpeaker}
                  onClick={() => {
                    if (latestIdx !== undefined) {
                      goToIndex(latestIdx);
                    }
                  }}
                  className={[
                    'shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]',
                    isCurrentSpeaker
                      ? 'border-[var(--accent-amber)] bg-[rgba(229,154,56,0.2)] text-[var(--accent-amber-bright)]'
                      : 'border-[var(--border-subtle)] bg-white/[0.03] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]',
                  ].join(' ')}
                >
                  {agent.name.split(' ')[0]}
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Camera Viewfinder Frame */}
        {currentCutaway ? (
          <div className="relative rounded-2xl border border-[var(--border-strong)] bg-[rgba(10,14,19,0.9)] p-5">
            {/* Viewfinder Corner Brackets */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-3 h-3.5 w-3.5 border-l-2 border-t-2 border-[var(--accent-amber)]/55"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-3 h-3.5 w-3.5 border-r-2 border-t-2 border-[var(--accent-amber)]/55"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-3 left-3 h-3.5 w-3.5 border-b-2 border-l-2 border-[var(--accent-amber)]/55"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-3 right-3 h-3.5 w-3.5 border-b-2 border-r-2 border-[var(--accent-amber)]/55"
            />

            {/* Speaker Avatar + Archetype + Status */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span
                  className={[
                    'flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 bg-[rgba(18,24,30,0.95)] text-sm font-bold text-[var(--text-primary)]',
                    speaker && speaker.status !== 'active' ? 'grayscale' : '',
                  ].join(' ')}
                  style={{ borderColor: accentColor }}
                >
                  {getInitials(speakerName)}
                </span>

                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-base font-bold text-[var(--text-primary)]">
                      {speakerName}
                    </p>
                    {speaker ? (
                      <span className="rounded-full border border-[var(--border-subtle)] bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-amber-bright)]">
                        {speaker.archetype}
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                    {speaker ? (
                      <span className="capitalize">
                        {speaker.status === 'jury'
                          ? `Jury Member${speaker.eliminatedRound ? ` (R${speaker.eliminatedRound})` : ''}`
                          : speaker.status === 'eliminated'
                            ? `Eliminated${speaker.eliminatedRound ? ` (R${speaker.eliminatedRound})` : ''}`
                            : 'Active Castaway'}
                      </span>
                    ) : null}
                    {currentCutaway.mood ? (
                      <span className="rounded-full border border-[#d96b38]/40 bg-[rgba(201,95,43,0.16)] px-2 py-0.5 text-[10px] font-medium capitalize text-[#ffd4be]">
                        Mood: {currentCutaway.mood}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <span className="rounded-full border border-[var(--accent-ember)]/50 bg-[rgba(201,95,43,0.16)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#f7bfa3]">
                Secret Cutaway
              </span>
            </div>

            {/* Quoted Cutaway Aside */}
            <blockquote
              data-testid="confessional-quote"
              className="mt-4 rounded-xl border-l-4 border-[var(--accent-amber)] bg-white/[0.03] px-4 py-3.5 text-sm italic leading-relaxed text-[#fcf0df] sm:text-base"
            >
              “{currentCutaway.line}”
            </blockquote>
          </div>
        ) : (
          <div className="flex min-h-[11rem] flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] bg-black/25 p-6 text-center">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              No Confessional Cutaways Recorded Yet
            </p>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[var(--text-secondary)]">
              Step the season forward to capture private in-character asides
              from the castaways.
            </p>
          </div>
        )}

        {/* Footer Browse Controls */}
        <div className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3.5">
          <button
            type="button"
            onClick={() => goToIndex(activeIndex - 1)}
            disabled={cutaways.length === 0 || activeIndex <= 0}
            className="min-h-[36px] rounded-xl border border-[var(--border-strong)] bg-white/[0.05] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-amber)]/70 hover:text-[var(--accent-amber-bright)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            ← Previous
          </button>

          <span className="font-mono text-xs tabular-nums text-[var(--text-secondary)]">
            {cutaways.length > 0
              ? `Cutaway ${activeIndex + 1} of ${cutaways.length}`
              : '0 / 0'}
          </span>

          <button
            type="button"
            onClick={() => goToIndex(activeIndex + 1)}
            disabled={
              cutaways.length === 0 || activeIndex >= cutaways.length - 1
            }
            className="min-h-[36px] rounded-xl border border-[var(--border-strong)] bg-white/[0.05] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-amber)]/70 hover:text-[var(--accent-amber-bright)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            Next →
          </button>
        </div>
      </div>
    </dialog>
  );
}
