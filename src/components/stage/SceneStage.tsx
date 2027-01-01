'use client';

import type { ComponentType, ReactNode } from 'react';
import { IslandStage } from './IslandStage';

export type StageMood = 'day' | 'tension';

export interface StageZone {
  id: string;
  label: string;
  mood: 'day' | 'tension' | 'any';
  /** Normalized horizontal coordinate (`0..100`). */
  x: number;
  /** Normalized vertical coordinate (`0..100`). */
  y: number;
}

export interface StagePawn {
  id: string;
  name: string;
  archetype: string;
  status: 'active' | 'eliminated' | 'jury';
  /** Normalized horizontal coordinate (`0..100`). */
  x: number;
  /** Normalized vertical coordinate (`0..100`). */
  y: number;
  zoneId?: string;
  isImmune?: boolean;
  isSpeaking?: boolean;
  speechPreview?: string;
  portraitKey?: string;
  accentColor?: string;
}

export interface SceneStageProps {
  mood: StageMood;
  backdropDayUrl: string;
  backdropNightUrl: string;
  zones: StageZone[];
  pawns: StagePawn[];
  activeSpeakerId?: string | null;
  immuneAgentId?: string | null;
  selectedZoneId?: string | null;
  selectedAgentId?: string | null;
  onSelectZone?: (zoneId: string) => void;
  onSelectAgent?: (agentId: string) => void;
  children?: ReactNode;
  /** Optional stage renderer key from the registry (defaults to `'island'`). */
  rendererId?: string;
}

export type StageRendererComponent = ComponentType<SceneStageProps>;

const STAGE_REGISTRY: Record<string, StageRendererComponent> = {
  island: IslandStage,
};

/**
 * Registers an alternative stage renderer (e.g. a future 3D WebGL stage)
 * behind the generic `<SceneStage />` contract without modifying HUD or engine code.
 */
export function registerStageRenderer(
  id: string,
  renderer: StageRendererComponent,
): void {
  STAGE_REGISTRY[id] = renderer;
}

const ARCHETYPE_COLORS: Record<string, string> = {
  strategist: '#E59A38',
  loyalist: '#5FA8A0',
  wildcard: '#D96B38',
  'social butterfly': '#E6B85C',
  'challenge beast': '#C95F2B',
  'under-the-radar': '#7FA382',
  diplomat: '#7AA4BE',
  villain: '#B84A39',
};

const FALLBACK_COLORS = [
  '#E59A38',
  '#5FA8A0',
  '#D96B38',
  '#7FA382',
  '#E6B85C',
  '#7AA4BE',
  '#C95F2B',
  '#B84A39',
];

export function getArchetypeAccentColor(
  archetype: string,
  fallbackIndex = 0,
): string {
  const key = archetype.trim().toLowerCase();
  return (
    ARCHETYPE_COLORS[key] ??
    FALLBACK_COLORS[Math.abs(fallbackIndex) % FALLBACK_COLORS.length]!
  );
}

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

/**
 * Generic swappable stage boundary.
 * Engine logic, API types, and HUD components depend only on `<SceneStage />`,
 * allowing Mode A's 2.5D `<IslandStage />` to be swapped for another renderer later.
 */
export function SceneStage(props: SceneStageProps) {
  const { rendererId = 'island', ...rest } = props;
  const Renderer = STAGE_REGISTRY[rendererId] ?? IslandStage;
  return <Renderer {...rest} />;
}
