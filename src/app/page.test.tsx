import '@testing-library/jest-dom/vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Home from './page';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

const sampleCartridges = [
  {
    id: 'outwit-island',
    mode: 'A',
    title: 'Outwit Island',
    subtitle: 'Tribal survival',
    tagline: 'Eight castaways, one torchlit crown.',
  },
];

const sampleSeasons = [
  {
    id: 'season-active-1',
    mode: 'A',
    cartridgeId: 'outwit-island',
    status: 'running',
    round: 2,
    slot: 2,
    seed: 1337,
    spentUsd: 0.14,
    budgetUsd: 0.4,
    winnerId: null,
    createdAt: '2027-01-01T10:00:00.000Z',
    updatedAt: '2027-01-01T10:05:00.000Z',
  },
  {
    id: 'season-done-2',
    mode: 'A',
    cartridgeId: 'outwit-island',
    status: 'completed',
    round: 6,
    slot: 3,
    seed: 4242,
    spentUsd: 0.36,
    budgetUsd: 0.4,
    winnerId: 'maya-chen',
    createdAt: '2027-01-01T08:00:00.000Z',
    updatedAt: '2027-01-01T09:00:00.000Z',
  },
];

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  pushMock.mockReset();

  // jsdom lacks native HTMLDialogElement showModal/close methods.
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Home page (SeasonLauncher)', () => {
  it('renders the empty state when no seasons exist', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/cartridges')) {
        return mockJsonResponse({ cartridges: sampleCartridges });
      }
      return mockJsonResponse({ seasons: [] });
    });

    render(<Home />);

    expect(
      await screen.findByRole('heading', {
        name: /launch your first outwit island season/i,
      }),
    ).toBeInTheDocument();
  });

  it('renders populated season cards with status, round/slot, winner, and links', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/cartridges')) {
        return mockJsonResponse({ cartridges: sampleCartridges });
      }
      return mockJsonResponse({ seasons: sampleSeasons });
    });

    render(<Home />);

    expect(await screen.findByText('season-active-1')).toBeInTheDocument();
    expect(screen.getByText('Round 2 • Slot 2/3')).toBeInTheDocument();
    expect(screen.getByText('running')).toBeInTheDocument();
    expect(
      screen.getByText('completed', { selector: 'span.capitalize' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Winner: Maya Chen')).toBeInTheDocument();
    expect(screen.getByText('$0.14 / $0.40')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Stage' })).toHaveAttribute(
      'href',
      '/seasons/season-active-1',
    );
    expect(screen.getByRole('link', { name: 'View Replay' })).toHaveAttribute(
      'href',
      '/seasons/season-done-2',
    );
  });

  it('opens and closes the native create season dialog', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/cartridges')) {
        return mockJsonResponse({ cartridges: sampleCartridges });
      }
      return mockJsonResponse({ seasons: [] });
    });

    render(<Home />);

    const newButtons = await screen.findAllByRole('button', {
      name: '+ New Season',
    });
    fireEvent.click(newButtons[0]);

    const dialog = screen.getByRole('dialog', { name: 'Create New Season' });
    expect(dialog).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(dialog).not.toHaveAttribute('open');
  });

  it('posts expected payload to POST /api/seasons and navigates to the created season', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/cartridges')) {
          return mockJsonResponse({ cartridges: sampleCartridges });
        }
        if (url.includes('/api/seasons') && init?.method === 'POST') {
          return mockJsonResponse({ season: { id: 'season-new-99' } }, 201);
        }
        return mockJsonResponse({ seasons: [] });
      });

    render(<Home />);

    const newButtons = await screen.findAllByRole('button', {
      name: '+ New Season',
    });
    fireEvent.click(newButtons[0]);

    fireEvent.change(screen.getByLabelText(/seed/i), {
      target: { value: '777' },
    });
    fireEvent.change(screen.getByLabelText(/budget cap/i), {
      target: { value: '0.75' },
    });
    fireEvent.click(screen.getByRole('radio', { name: /auto router/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Launch Season' }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/seasons/season-new-99');
    });

    const postCall = fetchSpy.mock.calls.find(
      ([url, init]) =>
        String(url).includes('/api/seasons') && init?.method === 'POST',
    );
    expect(postCall).toBeDefined();
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
      mode: 'A',
      cartridgeId: 'outwit-island',
      seed: 777,
      budgetUsd: 0.75,
      forceMock: false,
    });
  });
});
