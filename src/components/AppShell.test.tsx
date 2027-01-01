import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell, type AppShellProps } from './AppShell';

afterEach(() => {
  cleanup();
});

function buildProps(overrides: Partial<AppShellProps> = {}): AppShellProps {
  return {
    title: 'Outwit Island',
    round: 2,
    slot: 1,
    phaseLabel: 'Camp & Immunity',
    status: 'running',
    immuneAgentName: 'Maya Chen',
    spentUsd: 0.12,
    budgetUsd: 0.4,
    providerLabel: 'MockBrain',
    confessionalCount: 3,
    onStepSlot: vi.fn(),
    onStepRound: vi.fn(),
    onToggleAutoPlay: vi.fn(),
    onOpenConfessional: vi.fn(),
    onOpenRouterStatus: vi.fn(),
    mapSlot: <div data-testid="map-slot-content">Island Map View</div>,
    whisperSlot: <div data-testid="whisper-slot-content">Whisper Chat View</div>,
    ...overrides,
  };
}

describe('AppShell', () => {
  it('renders all 4 core tabs with proper ARIA roles, aria-selected, and roving tabIndex', () => {
    render(<AppShell {...buildProps()} />);

    const tablist = screen.getByRole('tablist', { name: /stage views/i });
    expect(tablist).toBeInTheDocument();

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Map',
      'Whisper Chat',
      'Tribal Vote',
      'Ledger',
    ]);

    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');
    expect(tabs[2]).toHaveAttribute('aria-selected', 'false');
    expect(tabs[2]).toHaveAttribute('tabindex', '-1');
    expect(tabs[3]).toHaveAttribute('aria-selected', 'false');
    expect(tabs[3]).toHaveAttribute('tabindex', '-1');

    // Only the active tabpanel is visible
    const activePanel = screen.getByRole('tabpanel', { name: 'Map' });
    expect(activePanel).toBeVisible();
    expect(tabs[0]).toHaveAttribute('aria-controls', activePanel.id);
    expect(screen.getByTestId('map-slot-content')).toBeVisible();
  });

  it('supports ArrowRight, ArrowLeft, Home, and End keyboard navigation across tabs', () => {
    render(<AppShell {...buildProps()} />);

    const mapTab = screen.getByRole('tab', { name: 'Map' });
    const whisperTab = screen.getByRole('tab', { name: 'Whisper Chat' });
    const voteTab = screen.getByRole('tab', { name: 'Tribal Vote' });
    const ledgerTab = screen.getByRole('tab', { name: 'Ledger' });

    mapTab.focus();
    fireEvent.keyDown(mapTab, { key: 'ArrowRight' });

    expect(whisperTab).toHaveAttribute('aria-selected', 'true');
    expect(whisperTab).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'Whisper Chat' })).toBeVisible();

    fireEvent.keyDown(whisperTab, { key: 'End' });
    expect(ledgerTab).toHaveAttribute('aria-selected', 'true');
    expect(ledgerTab).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'Ledger' })).toBeVisible();

    fireEvent.keyDown(ledgerTab, { key: 'ArrowLeft' });
    expect(voteTab).toHaveAttribute('aria-selected', 'true');
    expect(voteTab).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'Tribal Vote' })).toBeVisible();

    fireEvent.keyDown(voteTab, { key: 'Home' });
    expect(mapTab).toHaveAttribute('aria-selected', 'true');
    expect(mapTab).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'Map' })).toBeVisible();

    // Wraps around backwards from Map -> Ledger
    fireEvent.keyDown(mapTab, { key: 'ArrowLeft' });
    expect(ledgerTab).toHaveAttribute('aria-selected', 'true');
    expect(ledgerTab).toHaveFocus();
  });

  it('fires Step Slot, Step Round, and Auto-Play callbacks properly', () => {
    const onStepSlot = vi.fn();
    const onStepRound = vi.fn();
    const onToggleAutoPlay = vi.fn();

    render(
      <AppShell
        {...buildProps({
          onStepSlot,
          onStepRound,
          onToggleAutoPlay,
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /step slot/i }));
    expect(onStepSlot).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /step round/i }));
    expect(onStepRound).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /auto-play/i }));
    expect(onToggleAutoPlay).toHaveBeenCalledTimes(1);
  });

  it('renders custom votePanelSlot and ledgerPanelSlot when provided', () => {
    render(
      <AppShell
        {...buildProps({
          votePanelSlot: <div data-testid="custom-vote">Custom Vote Panel</div>,
          ledgerPanelSlot: (
            <div data-testid="custom-ledger">Custom Ledger Panel</div>
          ),
        })}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Tribal Vote' }));
    expect(screen.getByTestId('custom-vote')).toBeVisible();

    fireEvent.click(screen.getByRole('tab', { name: 'Ledger' }));
    expect(screen.getByTestId('custom-ledger')).toBeVisible();
  });
});
