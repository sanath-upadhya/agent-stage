'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { ScenarioCartridge } from '@/modes/types';
import type { EngineEvent } from '@/engine/types';
import type {
  AgentDto,
  SeasonSnapshotDto,
  SeasonSummaryDto,
} from '@/server/season-service';
import type { ProviderId } from '@/llm/types';
import {
  AppShell,
  type LedgerFallbackSummary,
  type StageTabId,
  type VoteFallbackItem,
} from './AppShell';
import { CastRow } from './CastRow';
import { ConfessionalDialog } from './ConfessionalDialog';
import { LedgerPanel } from './LedgerPanel';
import { RouterStatusDialog } from './RouterStatusDialog';
import { VotePanel } from './VotePanel';
import { WhisperFeed, type WhisperFilter } from './WhisperFeed';
import {
  SceneStage,
  getArchetypeAccentColor,
  type StageMood,
  type StagePawn,
  type StageZone,
} from './stage/SceneStage';

const AUTO_PLAY_DELAY_MS = 1800;
const SSE_RECONNECT_DELAY_MS = 2500;

const DEFAULT_SLOT_LABELS: readonly [string, string, string] = [
  'Camp & Immunity',
  'Off-Screen Scramble',
  'Tribal Council',
];

const DEFAULT_ZONES: StageZone[] = [
  { id: 'bamboo-shelter', label: 'Bamboo Shelter', mood: 'day', x: 34, y: 44 },
  { id: 'water-well', label: 'Water Well', mood: 'day', x: 50, y: 50 },
  { id: 'campfire', label: 'Campfire', mood: 'any', x: 68, y: 52 },
  { id: 'banyan-tree', label: 'Banyan Tree', mood: 'day', x: 65, y: 34 },
  { id: 'beach-cove', label: 'Beach Cove', mood: 'day', x: 47, y: 69 },
  { id: 'tribal-ring', label: 'Tribal Ring', mood: 'tension', x: 50, y: 58 },
];

const PROVIDER_DISPLAY_LABELS: Record<ProviderId, string> = {
  gemini_paid: 'gemini-paid',
  gemini_free: 'gemini-free',
  openrouter_free: 'openrouter:free',
  groq_free: 'groq-free',
  mock: 'MockBrain',
};

export interface SeasonStageClientProps {
  seasonId: string;
  initialCartridges?: ScenarioCartridge[];
}

function mergeEventsBySeq(
  existing: readonly EngineEvent[],
  incoming: readonly EngineEvent[],
): EngineEvent[] {
  if (incoming.length === 0) return [...existing];
  const seenSeq = new Set<number>();
  const merged: EngineEvent[] = [];

  for (const ev of existing) {
    if (typeof ev.seq === 'number') {
      seenSeq.add(ev.seq);
    }
    merged.push(ev);
  }
  for (const ev of incoming) {
    if (typeof ev.seq === 'number') {
      if (seenSeq.has(ev.seq)) continue;
      seenSeq.add(ev.seq);
    }
    merged.push(ev);
  }
  return merged;
}

function deriveProviderLabel(snapshot: SeasonSnapshotDto): string {
  const providers = snapshot.routerStatus?.providers ?? [];
  const active = providers.find(
    (provider) => provider.available && provider.state === 'closed',
  );
  if (active) {
    return PROVIDER_DISPLAY_LABELS[active.provider] ?? active.provider;
  }
  return 'MockBrain';
}

function extractLatestSpeaker(events: readonly EngineEvent[]): {
  speakerId: string | null;
  preview: string | null;
  event: EngineEvent | null;
} {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i]!;
    if (ev.kind === 'scramble' && Array.isArray(ev.payload.quotes)) {
      const quotes = ev.payload.quotes as Array<Record<string, unknown>>;
      for (let q = quotes.length - 1; q >= 0; q -= 1) {
        const quote = quotes[q];
        if (
          quote &&
          typeof quote.speakerId === 'string' &&
          typeof quote.line === 'string' &&
          quote.line.trim().length > 0
        ) {
          return {
            speakerId: quote.speakerId,
            preview: quote.line.trim(),
            event: ev,
          };
        }
      }
    }
    if (
      ev.kind === 'cutaway' &&
      ev.actorId &&
      typeof ev.payload.line === 'string' &&
      ev.payload.line.trim().length > 0
    ) {
      return {
        speakerId: ev.actorId,
        preview: ev.payload.line.trim(),
        event: ev,
      };
    }
    if (ev.actorId && typeof ev.payload.summary === 'string') {
      return {
        speakerId: ev.actorId,
        preview: ev.payload.summary.trim(),
        event: ev,
      };
    }
    if (typeof ev.payload.summary === 'string' && ev.payload.summary.trim()) {
      return {
        speakerId: ev.actorId,
        preview: ev.payload.summary.trim(),
        event: ev,
      };
    }
  }
  return { speakerId: null, preview: null, event: events[events.length - 1] ?? null };
}

function buildStagePawns(params: {
  agents: readonly AgentDto[];
  zones: readonly StageZone[];
  mood: StageMood;
  events: readonly EngineEvent[];
  immuneAgentId: string | null;
  activeSpeakerId: string | null;
  speechPreview: string | null;
}): StagePawn[] {
  const {
    agents,
    zones,
    mood,
    events,
    immuneAgentId,
    activeSpeakerId,
    speechPreview,
  } = params;

  const activeAgents = agents.filter((agent) => agent.status === 'active');
  const inactiveAgents = agents.filter((agent) => agent.status !== 'active');

  const pawns: StagePawn[] = [];

  if (mood === 'tension') {
    const ringZone =
      zones.find((z) => z.mood === 'tension') ??
      zones.find((z) => z.id === 'tribal-ring') ?? {
        id: 'tribal-ring',
        label: 'Tribal Ring',
        mood: 'tension' as const,
        x: 50,
        y: 56,
      };

    const count = Math.max(1, activeAgents.length);
    activeAgents.forEach((agent, index) => {
      // Arrange active castaways in an inviting arc around the central firepit
      const angle =
        count === 1
          ? Math.PI / 2
          : Math.PI * 0.15 + (index / count) * Math.PI * 1.7;
      const rx = 21;
      const ry = 16;
      const x = Math.min(84, Math.max(16, ringZone.x + Math.cos(angle) * rx));
      const y = Math.min(78, Math.max(24, ringZone.y + Math.sin(angle) * ry));

      pawns.push({
        id: agent.id,
        name: agent.name,
        archetype: agent.archetype,
        status: agent.status,
        x,
        y,
        zoneId: ringZone.id,
        isImmune: immuneAgentId === agent.id,
        isSpeaking: activeSpeakerId === agent.id,
        speechPreview:
          activeSpeakerId === agent.id ? (speechPreview ?? undefined) : undefined,
        portraitKey: agent.portraitKey,
        accentColor: getArchetypeAccentColor(agent.archetype, index),
      });
    });
  } else {
    const dayZones = zones.filter((z) => z.mood !== 'tension');
    const usableZones = dayZones.length > 0 ? dayZones : DEFAULT_ZONES.slice(0, 5);

    // Map agentId -> most recent mentioned location label/id
    const recentZoneByAgent = new Map<string, StageZone>();
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i]!;
      const loc =
        typeof ev.payload.location === 'string'
          ? ev.payload.location.trim().toLowerCase()
          : '';
      if (!loc) continue;
      const matchedZone = usableZones.find(
        (z) => z.label.toLowerCase() === loc || z.id.toLowerCase() === loc,
      );
      if (!matchedZone) continue;

      const participants = Array.isArray(ev.payload.participantIds)
        ? (ev.payload.participantIds as unknown[]).filter(
            (id): id is string => typeof id === 'string',
          )
        : [];
      const relatedIds = ev.actorId
        ? [ev.actorId, ...participants]
        : participants;
      for (const agentId of relatedIds) {
        if (!recentZoneByAgent.has(agentId)) {
          recentZoneByAgent.set(agentId, matchedZone);
        }
      }
    }

    // Group active agents by assigned zone so we can offset clusters cleanly
    const grouped = new Map<string, { zone: StageZone; members: AgentDto[] }>();
    activeAgents.forEach((agent, index) => {
      const assigned =
        recentZoneByAgent.get(agent.id) ??
        usableZones[index % usableZones.length]!;
      const bucket = grouped.get(assigned.id) ?? {
        zone: assigned,
        members: [],
      };
      bucket.members.push(agent);
      grouped.set(assigned.id, bucket);
    });

    const agentIndexById = new Map(agents.map((a, idx) => [a.id, idx]));

    for (const { zone, members } of grouped.values()) {
      const total = members.length;
      members.forEach((agent, slotIdx) => {
        const angle =
          total === 1 ? 0 : (slotIdx / total) * Math.PI * 2 - Math.PI / 2;
        const radiusX = total === 1 ? 0 : total === 2 ? 4.8 : 6.2;
        const radiusY = total === 1 ? 0 : total === 2 ? 3.2 : 4.6;
        const x = Math.min(86, Math.max(14, zone.x + Math.cos(angle) * radiusX));
        const y = Math.min(80, Math.max(22, zone.y + Math.sin(angle) * radiusY));

        pawns.push({
          id: agent.id,
          name: agent.name,
          archetype: agent.archetype,
          status: agent.status,
          x,
          y,
          zoneId: zone.id,
          isImmune: immuneAgentId === agent.id,
          isSpeaking: activeSpeakerId === agent.id,
          speechPreview:
            activeSpeakerId === agent.id
              ? (speechPreview ?? undefined)
              : undefined,
          portraitKey: agent.portraitKey,
          accentColor: getArchetypeAccentColor(
            agent.archetype,
            agentIndexById.get(agent.id) ?? 0,
          ),
        });
      });
    }
  }

  // Place eliminated / jury pawns neatly along the lower shore margin in dimmed state
  inactiveAgents.forEach((agent, idx) => {
    const x = Math.min(76, 22 + idx * 8);
    const y = 84;
    pawns.push({
      id: agent.id,
      name: agent.name,
      archetype: agent.archetype,
      status: agent.status,
      x,
      y,
      isImmune: false,
      isSpeaking: false,
      portraitKey: agent.portraitKey,
      accentColor: getArchetypeAccentColor(agent.archetype, activeAgents.length + idx),
    });
  });

  return pawns;
}

function buildVoteFallback(snapshot: SeasonSnapshotDto): VoteFallbackItem | null {
  const nameById = new Map(snapshot.agents.map((a) => [a.id, a.name]));
  const latestVote = [...snapshot.events]
    .reverse()
    .find((ev) => ev.kind === 'vote');
  if (!latestVote) return null;

  const rawTally = latestVote.payload.tally;
  const tallyEntries: Array<{ name: string; count: number }> = [];
  if (rawTally && typeof rawTally === 'object' && !Array.isArray(rawTally)) {
    for (const [targetId, count] of Object.entries(
      rawTally as Record<string, unknown>,
    )) {
      if (typeof count === 'number') {
        tallyEntries.push({
          name: nameById.get(targetId) ?? targetId,
          count,
        });
      }
    }
    tallyEntries.sort((a, b) => b.count - a.count);
  }

  const elimination = [...snapshot.events]
    .reverse()
    .find(
      (ev) => ev.kind === 'elimination' && ev.round === latestVote.round,
    );
  const eliminatedName =
    elimination && typeof elimination.payload.eliminatedName === 'string'
      ? elimination.payload.eliminatedName
      : null;

  return {
    round: latestVote.round,
    summary:
      typeof latestVote.payload.summary === 'string'
        ? latestVote.payload.summary
        : 'Tribal Council ballots tallied.',
    tallyEntries,
    eliminatedName,
    isFinale: latestVote.payload.isFinale === true,
  };
}

function buildLedgerFallback(
  snapshot: SeasonSnapshotDto,
): LedgerFallbackSummary {
  const nameById = new Map(snapshot.agents.map((a) => [a.id, a.name]));
  const activeAgents = snapshot.agents.filter((a) => a.status === 'active').length;
  const activeCardsCount = snapshot.cards.filter(
    (card) => card.consumedAt === null && card.charges > 0,
  ).length;
  const topTrustPairs = [...snapshot.trustEdges]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((edge) => ({
      from: nameById.get(edge.fromAgentId) ?? edge.fromAgentId,
      to: nameById.get(edge.toAgentId) ?? edge.toAgentId,
      score: edge.score,
    }));

  return {
    activeAgents,
    totalAgents: snapshot.agents.length,
    notebookCount: Object.keys(snapshot.notebooks).length,
    activeCardsCount,
    eventCount: snapshot.events.length,
    topTrustPairs,
  };
}

export function SeasonStageClient({
  seasonId,
  initialCartridges = [],
}: SeasonStageClientProps) {
  const [snapshot, setSnapshot] = useState<SeasonSnapshotDto | null>(null);
  const [cartridges, setCartridges] =
    useState<ScenarioCartridge[]>(initialCartridges);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isStepping, setIsStepping] = useState(false);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<
    'live' | 'connecting' | 'reconnecting' | 'offline'
  >(() =>
    typeof window === 'undefined' || typeof EventSource === 'undefined'
      ? 'offline'
      : 'connecting',
  );
  const [activeTab, setActiveTab] = useState<StageTabId>('map');
  const [whisperFilter, setWhisperFilter] = useState<WhisperFilter>('all');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [isConfessionalOpen, setIsConfessionalOpen] = useState(false);
  const [confessionalAgentId, setConfessionalAgentId] = useState<string | null>(
    null,
  );
  const [isRouterDialogOpen, setIsRouterDialogOpen] = useState(false);

  const mountedRef = useRef(true);
  const inFlightStepRef = useRef(false);
  const autoPlayRef = useRef(false);

  useEffect(() => {
    autoPlayRef.current = isAutoPlaying;
  }, [isAutoPlaying]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const requestSnapshot = useCallback(async (): Promise<SeasonSnapshotDto> => {
    const response = await fetch(
      `/api/seasons/${encodeURIComponent(seasonId)}`,
      { cache: 'no-store' },
    );
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      throw new Error(
        payload?.error?.message ??
          `Failed to load season (${response.status}).`,
      );
    }
    return (await response.json()) as SeasonSnapshotDto;
  }, [seasonId]);

  const fetchSnapshot = useCallback(
    async (options?: { silent?: boolean }) => {
      try {
        const data = await requestSnapshot();
        if (!mountedRef.current) return;
        setSnapshot(data);
        if (!options?.silent) {
          setErrorMessage(null);
        }
        if (data.season.status === 'completed') {
          setIsAutoPlaying(false);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        if (!options?.silent) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Unable to load season snapshot.',
          );
        }
      } finally {
        if (mountedRef.current && !options?.silent) {
          setIsLoading(false);
        }
      }
    },
    [requestSnapshot],
  );

  // Initial snapshot + optional cartridges fallback load
  useEffect(() => {
    let cancelled = false;

    requestSnapshot()
      .then((data) => {
        if (cancelled || !mountedRef.current) return;
        setSnapshot(data);
        setErrorMessage(null);
        if (data.season.status === 'completed') {
          setIsAutoPlaying(false);
        }
      })
      .catch((err) => {
        if (cancelled || !mountedRef.current) return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Unable to load season snapshot.',
        );
      })
      .finally(() => {
        if (!cancelled && mountedRef.current) {
          setIsLoading(false);
        }
      });

    if (initialCartridges.length === 0) {
      fetch('/api/cartridges')
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { cartridges?: ScenarioCartridge[] } | null) => {
          if (!cancelled && mountedRef.current && Array.isArray(data?.cartridges)) {
            setCartridges(data.cartridges);
          }
        })
        .catch(() => {
          // Cartridge metadata falls back cleanly to built-in Mode A defaults.
        });
    }

    return () => {
      cancelled = true;
    };
  }, [requestSnapshot, initialCartridges.length]);

  // Live SSE subscription with graceful reconnect & clean unmount close
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }

    let eventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closedByCleanup = false;

    const connect = () => {
      if (closedByCleanup || !mountedRef.current) return;

      const es = new EventSource(
        `/api/seasons/${encodeURIComponent(seasonId)}/stream`,
      );
      eventSource = es;

      es.addEventListener('open', () => {
        if (!mountedRef.current) return;
        setConnectionStatus('live');
      });

      es.addEventListener('snapshot', (rawEvent) => {
        if (!mountedRef.current) return;
        try {
          const parsed = JSON.parse((rawEvent as MessageEvent).data) as {
            snapshot?: SeasonSnapshotDto;
          };
          if (parsed.snapshot) {
            setSnapshot(parsed.snapshot);
            setIsLoading(false);
            setConnectionStatus('live');
            if (parsed.snapshot.season.status === 'completed') {
              setIsAutoPlaying(false);
            }
          }
        } catch {
          // Ignore malformed SSE frames.
        }
      });

      es.addEventListener('step', (rawEvent) => {
        if (!mountedRef.current) return;
        try {
          const parsed = JSON.parse((rawEvent as MessageEvent).data) as {
            season?: SeasonSummaryDto;
            events?: EngineEvent[];
          };
          setSnapshot((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              season: parsed.season ?? prev.season,
              events: mergeEventsBySeq(prev.events, parsed.events ?? []),
            };
          });
          if (parsed.season?.status === 'completed') {
            setIsAutoPlaying(false);
          }
          // Refresh full snapshot silently to pick up updated agents, immunity, notebooks, cards & spend
          void fetchSnapshot({ silent: true });
        } catch {
          // Ignore malformed SSE frames.
        }
      });

      es.addEventListener('status', (rawEvent) => {
        if (!mountedRef.current) return;
        try {
          const parsed = JSON.parse((rawEvent as MessageEvent).data) as {
            season?: SeasonSummaryDto;
          };
          if (parsed.season) {
            setSnapshot((prev) =>
              prev ? { ...prev, season: parsed.season! } : prev,
            );
            if (parsed.season.status === 'completed') {
              setIsAutoPlaying(false);
            }
          }
        } catch {
          // Ignore malformed SSE frames.
        }
      });

      es.onerror = () => {
        if (closedByCleanup || !mountedRef.current) return;
        setConnectionStatus('reconnecting');
        if (es.readyState === EventSource.CLOSED) {
          es.close();
          if (reconnectTimer === null) {
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              connect();
            }, SSE_RECONNECT_DELAY_MS);
          }
        }
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
      }
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [seasonId, fetchSnapshot]);

  const performStep = useCallback(
    async (count: 1 | 3, options?: { fromAutoPlay?: boolean }) => {
      if (inFlightStepRef.current) {
        return;
      }
      inFlightStepRef.current = true;
      setIsStepping(true);

      try {
        const response = await fetch(
          `/api/seasons/${encodeURIComponent(seasonId)}/step`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ count }),
          },
        );

        // Handle 409 Conflict gracefully without spamming alert banners
        if (response.status === 409) {
          return;
        }

        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(
            payload?.error?.message ??
              `Unable to advance season (${response.status}).`,
          );
        }

        const data = (await response.json()) as {
          snapshot?: SeasonSnapshotDto;
        };
        if (!mountedRef.current) return;

        if (data.snapshot) {
          setSnapshot(data.snapshot);
          if (data.snapshot.season.status === 'completed') {
            setIsAutoPlaying(false);
          }
        }
        setErrorMessage(null);
      } catch (err) {
        if (!mountedRef.current) return;
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to step season forward.',
        );
        if (options?.fromAutoPlay) {
          setIsAutoPlaying(false);
        }
      } finally {
        inFlightStepRef.current = false;
        if (mountedRef.current) {
          setIsStepping(false);
        }
      }
    },
    [seasonId],
  );

  const seasonStatus = snapshot?.season.status ?? null;

  // Auto-Play scheduler: steps one slot at a time with readable delay
  useEffect(() => {
    if (!isAutoPlaying || !seasonStatus || seasonStatus === 'completed') {
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      timerId = setTimeout(async () => {
        if (cancelled || !autoPlayRef.current) return;
        await performStep(1, { fromAutoPlay: true });
        if (!cancelled && autoPlayRef.current) {
          scheduleNext();
        }
      }, AUTO_PLAY_DELAY_MS);
    };

    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    };
  }, [isAutoPlaying, seasonStatus, performStep]);

  const activeCartridge = useMemo(() => {
    const targetId = snapshot?.season.cartridgeId;
    return (
      cartridges.find((c) => c.id === targetId) ??
      cartridges[0] ??
      null
    );
  }, [cartridges, snapshot?.season.cartridgeId]);

  const stageMood: StageMood =
    snapshot?.season.slot === 3 ? 'tension' : 'day';

  const latestSpeaker = useMemo(
    () => extractLatestSpeaker(snapshot?.events ?? []),
    [snapshot?.events],
  );

  const zones: StageZone[] = useMemo(
    () => activeCartridge?.zones ?? DEFAULT_ZONES,
    [activeCartridge],
  );

  const pawns = useMemo(() => {
    if (!snapshot) return [];
    return buildStagePawns({
      agents: snapshot.agents,
      zones,
      mood: stageMood,
      events: snapshot.events,
      immuneAgentId: snapshot.immuneAgentId,
      activeSpeakerId: latestSpeaker.speakerId,
      speechPreview: latestSpeaker.preview,
    });
  }, [
    snapshot,
    zones,
    stageMood,
    latestSpeaker.speakerId,
    latestSpeaker.preview,
  ]);

  const immuneAgentName = useMemo(() => {
    if (!snapshot?.immuneAgentId) return null;
    return (
      snapshot.agents.find((a) => a.id === snapshot.immuneAgentId)?.name ??
      snapshot.immuneAgentId
    );
  }, [snapshot]);

  const confessionalCount = useMemo(
    () =>
      (snapshot?.events ?? []).filter((event) => event.kind === 'cutaway')
        .length,
    [snapshot?.events],
  );

  const selectedAgent = useMemo(
    () => snapshot?.agents.find((a) => a.id === selectedAgentId) ?? null,
    [snapshot?.agents, selectedAgentId],
  );

  const winnerAgent = useMemo(() => {
    if (!snapshot?.season.winnerId) return null;
    return (
      snapshot.agents.find((a) => a.id === snapshot.season.winnerId) ?? null
    );
  }, [snapshot]);

  const voteFallback = useMemo(
    () => (snapshot ? buildVoteFallback(snapshot) : null),
    [snapshot],
  );

  const ledgerFallback = useMemo(
    () => (snapshot ? buildLedgerFallback(snapshot) : null),
    [snapshot],
  );

  const openConfessionalForAgent = useCallback((agentId?: string | null) => {
    setConfessionalAgentId(agentId ?? null);
    setIsConfessionalOpen(true);
  }, []);

  const handleOpenConfessional = useCallback(() => {
    openConfessionalForAgent(null);
  }, [openConfessionalForAgent]);

  const handleOpenRouterStatus = useCallback(() => {
    setIsRouterDialogOpen(true);
  }, []);

  const handleBudgetUpdated = useCallback((nextBudgetUsd: number) => {
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            season: {
              ...prev.season,
              budgetUsd: nextBudgetUsd,
            },
          }
        : prev,
    );
  }, []);

  if (isLoading && !snapshot) {
    return (
      <div className="relative flex min-h-dvh items-center justify-center bg-[var(--surface-bg-deep)] p-6 text-[var(--text-primary)]">
        <div className="glass-panel w-full max-w-md rounded-2xl p-6 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--accent-amber)]">
            Preparing Stage
          </p>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Loading season <span className="font-mono text-[var(--text-primary)]">{seasonId}</span>…
          </p>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="relative flex min-h-dvh items-center justify-center bg-[var(--surface-bg-deep)] p-6 text-[var(--text-primary)]">
        <main className="glass-panel w-full max-w-lg rounded-2xl p-6 text-center">
          <div
            role="alert"
            className="rounded-xl border border-[var(--accent-ember)]/60 bg-[rgba(201,95,43,0.18)] p-4 text-sm text-[#f7bfa3]"
          >
            {errorMessage ?? `Season "${seasonId}" could not be loaded.`}
          </div>
          <div className="mt-5 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => void fetchSnapshot()}
              className="rounded-full border border-[var(--accent-amber)] bg-[var(--accent-amber)] px-4 py-2 text-xs font-semibold text-[#14110b] hover:bg-[var(--accent-amber-bright)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              Retry
            </button>
            <Link
              href="/"
              className="rounded-full border border-[var(--border-strong)] bg-white/5 px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-amber)]"
            >
              ← Back to Launcher
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const slotLabels = activeCartridge?.slotLabels ?? DEFAULT_SLOT_LABELS;
  const phaseLabel =
    snapshot.season.status === 'completed'
      ? 'Season Complete'
      : (slotLabels[snapshot.season.slot - 1] ?? `Slot ${snapshot.season.slot}`);

  const backdropDayUrl =
    activeCartridge?.theme.dayBackdrop ?? '/design/camp-day.jpg';
  const backdropNightUrl =
    activeCartridge?.theme.nightBackdrop ?? '/design/tribal-night.jpg';

  const alertBanner = errorMessage ? (
    <div
      role="alert"
      className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-xl border-[var(--accent-ember)]/65 bg-[rgba(56,22,14,0.88)] px-3.5 py-2 text-xs text-[#ffd7be]"
    >
      <span>{errorMessage}</span>
      <button
        type="button"
        onClick={() => setErrorMessage(null)}
        className="rounded-full border border-[#ffd7be]/30 px-2.5 py-0.5 text-[11px] font-medium hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
      >
        Dismiss
      </button>
    </div>
  ) : null;

  const finaleBanner =
    snapshot.season.status === 'completed' && snapshot.season.winnerId ? (
      <div
        role="status"
        data-testid="finale-banner"
        className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border-[var(--accent-amber-bright)]/65 bg-[rgba(40,28,12,0.88)] px-4 py-2.5"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-amber)] text-sm font-bold text-[#14110b]"
          >
            ★
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--accent-amber-bright)]">
              Sole Survivor Crowned
            </p>
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              {winnerAgent?.name ?? snapshot.season.winnerId}
              {winnerAgent ? ` • ${winnerAgent.archetype}` : ''} wins{' '}
              {activeCartridge?.title ?? 'Outwit Island'}!
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('vote')}
            className="rounded-full border border-[var(--accent-amber)]/65 bg-[rgba(229,154,56,0.18)] px-3 py-1 text-xs font-medium text-[var(--accent-amber-bright)] hover:bg-[rgba(229,154,56,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            View Final Vote
          </button>
          <Link
            href="/"
            className="rounded-full border border-[var(--border-strong)] bg-white/5 px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-amber)]"
          >
            New Season
          </Link>
        </div>
      </div>
    ) : null;

  const latestSpeakerName = latestSpeaker.speakerId
    ? (snapshot.agents.find((a) => a.id === latestSpeaker.speakerId)?.name ??
      latestSpeaker.speakerId)
    : 'Island Feed';

  const mapSlot = (
    <SceneStage
      mood={stageMood}
      backdropDayUrl={backdropDayUrl}
      backdropNightUrl={backdropNightUrl}
      zones={zones}
      pawns={pawns}
      activeSpeakerId={latestSpeaker.speakerId}
      immuneAgentId={snapshot.immuneAgentId}
      selectedZoneId={selectedZoneId}
      selectedAgentId={selectedAgentId}
      onSelectZone={(zoneId) =>
        setSelectedZoneId((prev) => (prev === zoneId ? null : zoneId))
      }
      onSelectAgent={(agentId) =>
        setSelectedAgentId((prev) => (prev === agentId ? null : agentId))
      }
    >
      {/* CastRow Overlay: compact top strip on mobile, right-edge card on desktop */}
      <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-30 lg:inset-x-auto lg:right-4 lg:top-4 lg:w-60">
        <div className="pointer-events-auto">
          <CastRow
            agents={snapshot.agents}
            immuneAgentId={snapshot.immuneAgentId}
            activeSpeakerId={latestSpeaker.speakerId}
            selectedAgentId={selectedAgentId}
            onSelectAgent={(agentId) =>
              setSelectedAgentId((prev) => (prev === agentId ? null : agentId))
            }
          />
        </div>
      </div>

      {/* Compact Selected Agent Quick-Inspect Card */}
      {selectedAgent ? (
        <aside
          data-stage-ui="true"
          aria-label={`Inspecting ${selectedAgent.name}`}
          className="glass-panel absolute bottom-32 left-3 z-30 w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl p-3.5 sm:bottom-36 sm:left-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--accent-amber)]">
                {selectedAgent.archetype}
              </p>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {selectedAgent.name}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setSelectedAgentId(null)}
              aria-label={`Close ${selectedAgent.name} details`}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              ×
            </button>
          </div>

          {selectedAgent.catchphrase ? (
            <p className="mt-2 text-xs italic text-[#fbead9]">
              “{selectedAgent.catchphrase}”
            </p>
          ) : null}

          {snapshot.notebooks[selectedAgent.id]?.summary.nextMove ? (
            <p className="mt-2 rounded-lg border border-[var(--border-subtle)] bg-black/25 px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--accent-amber-bright)]">
                Next move:
              </span>{' '}
              {snapshot.notebooks[selectedAgent.id]!.summary.nextMove}
            </p>
          ) : null}

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className="rounded-full border border-[var(--accent-amber)]/65 bg-[rgba(229,154,56,0.18)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-amber-bright)] transition-colors hover:bg-[rgba(229,154,56,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              Inspect Notebook
            </button>
            <button
              type="button"
              onClick={() => openConfessionalForAgent(selectedAgent.id)}
              className="rounded-full border border-[var(--accent-ember)]/60 bg-[rgba(201,95,43,0.16)] px-2.5 py-1 text-[11px] font-medium text-[#ffd7be] transition-colors hover:bg-[rgba(201,95,43,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              Confessional Cam
            </button>
          </div>
        </aside>
      ) : null}

      {/* Subtle Latest-Beat Ticker */}
      {latestSpeaker.preview ? (
        <div
          data-stage-ui="true"
          className="pointer-events-auto absolute bottom-20 right-3 z-30 hidden max-w-sm sm:bottom-24 sm:right-4 md:block"
        >
          <button
            type="button"
            onClick={() => setActiveTab('whisper')}
            className="glass-panel block w-full rounded-2xl px-3.5 py-2.5 text-left transition-colors hover:border-[var(--accent-amber)]/65 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--accent-amber-bright)]">
                Latest • {latestSpeakerName}
              </span>
              <span className="text-[10px] text-[var(--text-secondary)]">
                Open Chat →
              </span>
            </span>
            <span className="mt-1 line-clamp-2 block text-xs leading-relaxed text-[var(--text-primary)]/95">
              {latestSpeaker.preview}
            </span>
          </button>
        </div>
      ) : null}
    </SceneStage>
  );

  const whisperSlot = (
    <WhisperFeed
      events={snapshot.events}
      agents={snapshot.agents}
      filter={whisperFilter}
      onFilterChange={setWhisperFilter}
      selectedAgentId={selectedAgentId}
      onSelectAgent={(agentId) => setSelectedAgentId(agentId)}
    />
  );

  const votePanelSlot = (
    <VotePanel
      events={snapshot.events}
      agents={snapshot.agents}
      cards={snapshot.cards}
      currentRound={snapshot.season.round}
      currentSlot={snapshot.season.slot}
      winnerId={snapshot.season.winnerId}
      onSelectAgent={(agentId) => {
        setSelectedAgentId(agentId);
        setActiveTab('ledger');
      }}
    />
  );

  const ledgerPanelSlot = (
    <LedgerPanel
      agents={snapshot.agents}
      notebooks={snapshot.notebooks}
      trustEdges={snapshot.trustEdges}
      cards={snapshot.cards}
      events={snapshot.events}
      immuneAgentId={snapshot.immuneAgentId}
      selectedAgentId={selectedAgentId}
      onSelectAgent={(agentId) => setSelectedAgentId(agentId)}
      onOpenConfessional={(agentId) => openConfessionalForAgent(agentId)}
    />
  );

  const dialogsSlot = (
    <>
      <ConfessionalDialog
        open={isConfessionalOpen}
        onClose={() => setIsConfessionalOpen(false)}
        events={snapshot.events}
        agents={snapshot.agents}
        initialAgentId={confessionalAgentId}
      />
      <RouterStatusDialog
        open={isRouterDialogOpen}
        onClose={() => setIsRouterDialogOpen(false)}
        seasonId={snapshot.season.id}
        spentUsd={snapshot.season.spentUsd}
        budgetUsd={snapshot.season.budgetUsd}
        routerStatus={snapshot.routerStatus}
        usageSummary={snapshot.usageSummary}
        onBudgetUpdated={handleBudgetUpdated}
      />
    </>
  );

  return (
    <AppShell
      title={activeCartridge?.title ?? 'Outwit Island'}
      round={snapshot.season.round}
      slot={snapshot.season.slot}
      phaseLabel={phaseLabel}
      status={snapshot.season.status}
      immuneAgentName={immuneAgentName}
      spentUsd={snapshot.season.spentUsd}
      budgetUsd={snapshot.season.budgetUsd}
      providerLabel={deriveProviderLabel(snapshot)}
      confessionalCount={confessionalCount}
      isStepping={isStepping}
      isAutoPlaying={isAutoPlaying}
      connectionStatus={connectionStatus}
      onStepSlot={() => void performStep(1)}
      onStepRound={() => void performStep(3)}
      onToggleAutoPlay={() => setIsAutoPlaying((prev) => !prev)}
      onOpenConfessional={handleOpenConfessional}
      onOpenRouterStatus={handleOpenRouterStatus}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      mapSlot={mapSlot}
      whisperSlot={whisperSlot}
      votePanelSlot={votePanelSlot}
      ledgerPanelSlot={ledgerPanelSlot}
      voteFallback={voteFallback}
      ledgerFallback={ledgerFallback}
      alertBanner={alertBanner}
      finaleBanner={finaleBanner}
      dialogsSlot={dialogsSlot}
    />
  );
}
