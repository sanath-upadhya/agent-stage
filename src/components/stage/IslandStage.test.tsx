import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IslandStage } from './IslandStage';
import type { SceneStageProps } from './SceneStage';

const SAMPLE_ZONES: SceneStageProps['zones'] = [
  { id: 'water-well', label: 'Water Well', mood: 'day', x: 50, y: 50 },
  { id: 'campfire', label: 'Campfire', mood: 'any', x: 68, y: 52 },
  { id: 'tribal-ring', label: 'Tribal Ring', mood: 'tension', x: 50, y: 58 },
];

const SAMPLE_PAWNS: SceneStageProps['pawns'] = [
  {
    id: 'maya',
    name: 'Maya Chen',
    archetype: 'Strategist',
    status: 'active',
    x: 45,
    y: 48,
    isImmune: true,
    isSpeaking: true,
    speechPreview: 'We split the vote tonight.',
  },
  {
    id: 'devon',
    name: 'Devon Brooks',
    archetype: 'Loyalist',
    status: 'eliminated',
    x: 24,
    y: 82,
  },
];

function buildStageProps(
  overrides: Partial<SceneStageProps> = {},
): SceneStageProps {
  return {
    mood: 'day',
    backdropDayUrl: '/design/camp-day.jpg',
    backdropNightUrl: '/design/tribal-night.jpg',
    zones: SAMPLE_ZONES,
    pawns: SAMPLE_PAWNS,
    activeSpeakerId: 'maya',
    immuneAgentId: 'maya',
    onSelectZone: vi.fn(),
    onSelectAgent: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  // Gracefully mock Canvas 2D getContext in jsdom
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('IslandStage', () => {
  it('switches backdrop URL cleanly between day and tension moods', () => {
    const { rerender } = render(<IslandStage {...buildStageProps({ mood: 'day' })} />);

    const stage = screen.getByTestId('island-stage');
    expect(stage).toHaveAttribute('data-mood', 'day');
    expect(stage).toHaveAttribute('data-active-backdrop', '/design/camp-day.jpg');
    expect(screen.getByTestId('stage-backdrop-day')).toHaveAttribute(
      'data-active',
      'true',
    );
    expect(screen.getByTestId('stage-backdrop-night')).toHaveAttribute(
      'data-active',
      'false',
    );

    // Day shows Water Well + Campfire, hides Tribal Ring
    expect(
      screen.getByRole('button', { name: 'Water Well' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Tribal Ring' }),
    ).not.toBeInTheDocument();

    // Switch to tension mood (Slot 3 Tribal Council)
    rerender(<IslandStage {...buildStageProps({ mood: 'tension' })} />);

    expect(stage).toHaveAttribute('data-mood', 'tension');
    expect(stage).toHaveAttribute(
      'data-active-backdrop',
      '/design/tribal-night.jpg',
    );
    expect(screen.getByTestId('stage-backdrop-day')).toHaveAttribute(
      'data-active',
      'false',
    );
    expect(screen.getByTestId('stage-backdrop-night')).toHaveAttribute(
      'data-active',
      'true',
    );
    expect(
      screen.getByRole('button', { name: 'Tribal Ring' }),
    ).toBeInTheDocument();
  });

  it('renders accessible pawn buttons with immunity, speaker, and eliminated states', () => {
    const onSelectAgent = vi.fn();
    render(<IslandStage {...buildStageProps({ onSelectAgent })} />);

    const mayaBtn = screen.getByRole('button', {
      name: /Maya Chen — Strategist, Immune, Speaking/i,
    });
    expect(mayaBtn).toHaveAttribute('data-immune', 'true');
    expect(mayaBtn).toHaveAttribute('data-speaking', 'true');

    const devonBtn = screen.getByRole('button', {
      name: /Devon Brooks — Loyalist, Eliminated/i,
    });
    expect(devonBtn).toHaveAttribute('data-status', 'eliminated');

    fireEvent.click(mayaBtn);
    expect(onSelectAgent).toHaveBeenCalledWith('maya');
  });

  it('exposes zoom in, zoom out, and reset controls that update viewport scale', () => {
    render(<IslandStage {...buildStageProps()} />);

    const zoomIn = screen.getByRole('button', { name: /zoom in/i });
    const zoomOut = screen.getByRole('button', { name: /zoom out/i });
    const resetBtn = screen.getByRole('button', { name: /reset zoom and pan/i });

    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(zoomOut).toBeDisabled();
    expect(resetBtn).toBeDisabled();

    fireEvent.click(zoomIn);
    expect(screen.getByText('120%')).toBeInTheDocument();
    expect(zoomOut).toBeEnabled();
    expect(resetBtn).toBeEnabled();

    fireEvent.click(resetBtn);
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(resetBtn).toBeDisabled();
  });
});
