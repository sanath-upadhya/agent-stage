import '@testing-library/jest-dom/vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEvent } from '@/engine/types';
import type { RouterStatusDto, UsageSummaryDto } from '@/server/season-service';
import {
  ConfessionalDialog,
  type ConfessionalAgent,
} from './ConfessionalDialog';
import { RouterStatusDialog } from './RouterStatusDialog';

let showModalSpy: ReturnType<typeof vi.fn>;
let closeSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  showModalSpy = vi.fn(function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  closeSpy = vi.fn(function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  });

  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal =
      showModalSpy as unknown as typeof HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.close =
      closeSpy as unknown as typeof HTMLDialogElement.prototype.close;
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sampleAgents: ConfessionalAgent[] = [
  { id: 'maya', name: 'Maya Chen', archetype: 'Strategist', status: 'active' },
  {
    id: 'victor',
    name: 'Victor Hale',
    archetype: 'Villain',
    status: 'active',
  },
];

const sampleEvents: EngineEvent[] = [
  {
    seq: 1,
    round: 1,
    slot: 1,
    kind: 'cutaway',
    zone: 'secret',
    actorId: 'maya',
    audienceIds: ['maya', '__spectator__'],
    payload: {
      line: 'Wearing this necklace lets me steer tonight without drawing heat.',
      mood: 'focused',
    },
  },
  {
    seq: 2,
    round: 2,
    slot: 3,
    kind: 'cutaway',
    zone: 'secret',
    actorId: 'victor',
    audienceIds: ['victor', '__spectator__'],
    payload: {
      line: 'Everyone thinks I am bluffing, which makes the idol twice as lethal.',
      mood: 'calculating',
    },
  },
];

const sampleRouterStatus: RouterStatusDto = {
  providers: [
    {
      provider: 'gemini_paid',
      state: 'open',
      consecutiveFailures: 3,
      openedAt: 1000,
      cooldownUntil: 31000,
      lastError: 'HTTP 429 rate_limit',
      available: true,
      availableByTier: { decision: true, scramble: true, narrative: true },
    },
    {
      provider: 'gemini_free',
      state: 'half_open',
      consecutiveFailures: 1,
      openedAt: null,
      cooldownUntil: null,
      available: true,
      availableByTier: { decision: true, scramble: true, narrative: true },
    },
    {
      provider: 'openrouter_free',
      state: 'closed',
      consecutiveFailures: 0,
      openedAt: null,
      cooldownUntil: null,
      available: false,
      availableByTier: { decision: false, scramble: false, narrative: false },
    },
    {
      provider: 'groq_free',
      state: 'closed',
      consecutiveFailures: 0,
      openedAt: null,
      cooldownUntil: null,
      available: false,
      availableByTier: { decision: false, scramble: false, narrative: false },
    },
    {
      provider: 'mock',
      state: 'closed',
      consecutiveFailures: 0,
      openedAt: null,
      cooldownUntil: null,
      available: true,
      availableByTier: { decision: true, scramble: true, narrative: true },
    },
  ],
};

const sampleUsageSummary: UsageSummaryDto = {
  calls: 5,
  inputTokens: 4200,
  outputTokens: 1300,
  costUsd: 0.14,
  globalSpendUsd: 1.82,
  fallbackCalls: 2,
  byProvider: {
    gemini_paid: {
      calls: 3,
      inputTokens: 2800,
      outputTokens: 900,
      costUsd: 0.14,
    },
    mock: {
      calls: 2,
      inputTokens: 1400,
      outputTokens: 400,
      costUsd: 0,
    },
  },
  byTier: {
    decision: { calls: 2, inputTokens: 1100, outputTokens: 350, costUsd: 0.03 },
    scramble: { calls: 1, inputTokens: 1600, outputTokens: 500, costUsd: 0.05 },
    narrative: {
      calls: 2,
      inputTokens: 1500,
      outputTokens: 450,
      costUsd: 0.06,
    },
  },
};

describe('ConfessionalDialog', () => {
  it('opens via .showModal(), browses cutaways with Previous / Next, and closes on backdrop click & cancel', () => {
    const onClose = vi.fn();
    render(
      <ConfessionalDialog
        open
        onClose={onClose}
        events={sampleEvents}
        agents={sampleAgents}
      />,
    );

    expect(showModalSpy).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole('dialog', { name: /confessional cam/i });
    expect(dialog).toBeVisible();
    expect(screen.getByTestId('confessional-rec-badge')).toHaveTextContent(
      'REC',
    );

    // Defaults to latest cutaway (#2: Victor Hale)
    expect(screen.getByText('Cutaway 2 of 2')).toBeInTheDocument();
    expect(screen.getByTestId('confessional-quote')).toHaveTextContent(
      /everyone thinks i am bluffing/i,
    );

    // Browse backward to Cutaway 1 (Maya Chen)
    fireEvent.click(screen.getByRole('button', { name: /previous/i }));
    expect(screen.getByText('Cutaway 1 of 2')).toBeInTheDocument();
    expect(screen.getByTestId('confessional-quote')).toHaveTextContent(
      /wearing this necklace lets me steer/i,
    );

    // Browse forward back to Cutaway 2
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(screen.getByText('Cutaway 2 of 2')).toBeInTheDocument();

    // Light-dismiss backdrop click directly on <dialog>
    fireEvent.click(dialog);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('jumps directly to a specific agent confessional when initialAgentId is provided and closes on cancel event', () => {
    const onClose = vi.fn();
    render(
      <ConfessionalDialog
        open
        onClose={onClose}
        events={sampleEvents}
        agents={sampleAgents}
        initialAgentId="maya"
      />,
    );

    const dialog = screen.getByRole('dialog', { name: /confessional cam/i });
    expect(screen.getByText('Cutaway 1 of 2')).toBeInTheDocument();
    expect(screen.getByTestId('confessional-quote')).toHaveTextContent(
      /wearing this necklace/i,
    );

    // Escape / native cancel event dismisses cleanly
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('RouterStatusDialog', () => {
  it('opens via .showModal(), renders circuit-breaker cascade & usage breakdown, submits PATCH budget update, and light-dismisses', async () => {
    const onClose = vi.fn();
    const onBudgetUpdated = vi.fn();

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            season: { id: 's_test_1', budgetUsd: 1.25 },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );

    render(
      <RouterStatusDialog
        open
        onClose={onClose}
        seasonId="s_test_1"
        spentUsd={0.14}
        budgetUsd={0.4}
        routerStatus={sampleRouterStatus}
        usageSummary={sampleUsageSummary}
        onBudgetUpdated={onBudgetUpdated}
      />,
    );

    expect(showModalSpy).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole('dialog', {
      name: /llm router & spend status/i,
    });
    expect(dialog).toBeVisible();

    // Displays Fallback Active badge & circuit-breaker states (open / half-open / closed)
    expect(screen.getByTestId('fallback-active-badge')).toHaveTextContent(
      'Fallback Active',
    );
    expect(screen.getByTestId('provider-row-gemini_paid')).toHaveTextContent(
      'Failures: 3',
    );
    expect(screen.getByTestId('provider-row-gemini_paid')).toHaveTextContent(
      'open',
    );
    expect(screen.getByTestId('provider-row-gemini_free')).toHaveTextContent(
      'half-open',
    );
    expect(screen.getByTestId('provider-row-mock')).toHaveTextContent('closed');

    // Displays token & cost summary breakdown
    expect(screen.getByText('4,200')).toBeInTheDocument();
    expect(screen.getByText('1,300')).toBeInTheDocument();

    // Update Budget Cap via form and submit PATCH /api/seasons/s_test_1
    const budgetInput = screen.getByLabelText(/budget cap \(usd\)/i);
    fireEvent.change(budgetInput, { target: { value: '1.25' } });
    fireEvent.click(screen.getByRole('button', { name: /save budget/i }));

    await waitFor(() => {
      expect(onBudgetUpdated).toHaveBeenCalledWith(1.25);
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/seasons/s_test_1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ budgetUsd: 1.25 }),
      }),
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Budget cap updated to $1.25.',
    );

    // Light-dismiss backdrop click closes dialog
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows an accessible role="alert" message when PATCH /api/seasons/:id fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'validation_error',
            message: 'Budget exceeds allowed maximum.',
          },
        }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );

    render(
      <RouterStatusDialog
        open
        onClose={vi.fn()}
        seasonId="s_test_2"
        spentUsd={0.14}
        budgetUsd={0.4}
        routerStatus={sampleRouterStatus}
        usageSummary={sampleUsageSummary}
      />,
    );

    fireEvent.change(screen.getByLabelText(/budget cap \(usd\)/i), {
      target: { value: '0.85' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save budget/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Budget exceeds allowed maximum.',
    );
  });
});
