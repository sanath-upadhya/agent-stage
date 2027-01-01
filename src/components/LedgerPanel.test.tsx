import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineEvent, LeverageCard, TrustEdge } from '@/engine/types';
import { LedgerPanel } from './LedgerPanel';
import type { NotebookDrawerAgent, NotebookEntryInput } from './NotebookDrawer';

afterEach(() => {
  cleanup();
});

const agents: NotebookDrawerAgent[] = [
  {
    id: 'maya',
    name: 'Maya Chen',
    archetype: 'Strategist',
    status: 'active',
    strategyStyle: 'Builds quiet majority blocs.',
  },
  {
    id: 'victor',
    name: 'Victor Hale',
    archetype: 'Villain',
    status: 'active',
    strategyStyle: 'Engineers public fractures.',
  },
  {
    id: 'chloe',
    name: 'Chloe Park',
    archetype: 'Social Butterfly',
    status: 'jury',
    eliminatedRound: 3,
  },
];

const notebooks: Record<string, NotebookEntryInput> = {
  maya: {
    tokenEstimate: 118,
    updatedRound: 2,
    summary: {
      goal: 'Keep numbers tight through the merge.',
      alliances: ['Core well pact with Chloe'],
      suspicions: ['Victor holds a secret cove idol'],
      recentFacts: ['R2: Won immunity challenge at Tide-Line'],
      nextMove: 'Flush Victor idol with a split vote.',
    },
  },
  victor: {
    tokenEstimate: 164,
    updatedRound: 2,
    summary: {
      goal: 'Control every blindside.',
      alliances: ['Tactical truce with Tomas'],
      suspicions: ['Maya is rallying votes against me'],
      recentFacts: ['R1: Found cove leverage'],
      nextMove: 'Play Sea-Glass Idol if whispers turn quiet.',
    },
  },
  chloe: {
    tokenEstimate: 62,
    updatedRound: 3,
    summary: {
      goal: 'Evaluate finalists fairly from the jury.',
      alliances: [],
      suspicions: [],
      recentFacts: ['R3: Blindsided at Tribal Council'],
      nextMove: 'Watch how Maya handles the endgame.',
    },
  },
};

const trustEdges: TrustEdge[] = [
  { fromAgentId: 'maya', toAgentId: 'victor', score: -65, updatedRound: 2 },
  { fromAgentId: 'maya', toAgentId: 'chloe', score: 72, updatedRound: 2 },
  { fromAgentId: 'victor', toAgentId: 'maya', score: -40, updatedRound: 2 },
  { fromAgentId: 'victor', toAgentId: 'chloe', score: 10, updatedRound: 2 },
  { fromAgentId: 'chloe', toAgentId: 'maya', score: 58, updatedRound: 2 },
  { fromAgentId: 'chloe', toAgentId: 'victor', score: -80, updatedRound: 3 },
];

const cards: LeverageCard[] = [
  {
    id: 'idol-banyan',
    ownerAgentId: 'maya',
    kind: 'idol',
    label: 'Banyan Immunity Idol',
    charges: 1,
    visibility: 'secret',
    triggerWindow: 'tribal_vote',
    consumedAt: null,
  },
  {
    id: 'extra-vote-well',
    ownerAgentId: 'maya',
    kind: 'extra_vote',
    label: 'Extra Vote',
    charges: 0,
    visibility: 'public',
    triggerWindow: 'tribal_vote',
    consumedAt: '2027-01-01T11:00:00.000Z',
  },
  {
    id: 'idol-cove',
    ownerAgentId: 'victor',
    kind: 'idol',
    label: 'Sea-Glass Immunity Idol',
    charges: 1,
    visibility: 'secret',
    triggerWindow: 'tribal_vote',
    consumedAt: null,
  },
];

const events: EngineEvent[] = [
  {
    seq: 1,
    round: 1,
    slot: 1,
    kind: 'narrative',
    zone: 'public',
    actorId: 'maya',
    audienceIds: ['*'],
    payload: { summary: 'Maya claims Round 1 immunity.' },
  },
  {
    seq: 2,
    round: 1,
    slot: 2,
    kind: 'scramble',
    zone: 'secret',
    actorId: 'victor',
    audienceIds: ['victor', '__spectator__'],
    payload: { summary: 'Victor hides the Sea-Glass Idol near the cove.' },
  },
];

describe('LedgerPanel', () => {
  it('renders TrustMatrix cells with accurate directed scores and accessible labels', () => {
    render(
      <LedgerPanel
        agents={agents}
        notebooks={notebooks}
        trustEdges={trustEdges}
        cards={cards}
        events={events}
      />,
    );

    const mayaToVictor = screen.getByLabelText(
      'Maya Chen trust toward Victor Hale: -65',
    );
    expect(mayaToVictor).toBeInTheDocument();
    expect(mayaToVictor).toHaveTextContent('-65');
    expect(mayaToVictor).toHaveAttribute('data-score', '-65');

    const mayaToChloe = screen.getByLabelText(
      'Maya Chen trust toward Chloe Park: +72',
    );
    expect(mayaToChloe).toHaveTextContent('+72');

    // Asymmetric reverse edge
    const victorToMaya = screen.getByLabelText(
      'Victor Hale trust toward Maya Chen: -40',
    );
    expect(victorToMaya).toHaveTextContent('-40');

    // Self diagonal cell
    expect(
      screen.getByLabelText(
        'Maya Chen trust toward Maya Chen: self (not applicable)',
      ),
    ).toHaveTextContent('—');
  });

  it('displays O(1) notebook token meter and LeverageCard inventory, and updates when switching selected agent', () => {
    render(
      <LedgerPanel
        agents={agents}
        notebooks={notebooks}
        trustEdges={trustEdges}
        cards={cards}
        events={events}
        immuneAgentId="maya"
      />,
    );

    // Defaults to first active agent (Maya Chen)
    expect(screen.getByTestId('notebook-token-meter-label')).toHaveTextContent(
      '118 / 250 tokens',
    );
    expect(
      screen.getByRole('progressbar', {
        name: 'Maya Chen notebook token usage',
      }),
    ).toHaveAttribute('aria-valuenow', '118');

    expect(
      screen.getByText('Flush Victor idol with a split vote.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Victor holds a secret cove idol'),
    ).toBeInTheDocument();

    // Maya holds 2 cards: 1 active SECRET idol + 1 consumed PUBLIC extra vote
    const mayaCards = screen.getAllByTestId('leverage-card-item');
    expect(mayaCards).toHaveLength(2);
    expect(screen.getByText('Banyan Immunity Idol')).toBeInTheDocument();
    expect(screen.getByText('SECRET')).toBeInTheDocument();
    expect(screen.getByText('PUBLIC')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Consumed')).toBeInTheDocument();

    // Switch selected agent to Victor Hale via selector strip
    const selectorGroup = screen.getByRole('group', {
      name: /select castaway notebook/i,
    });
    const victorBtn = Array.from(selectorGroup.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Victor Hale'),
    );
    expect(victorBtn).toBeDefined();
    fireEvent.click(victorBtn!);

    expect(screen.getByTestId('notebook-token-meter-label')).toHaveTextContent(
      '164 / 250 tokens',
    );
    expect(
      screen.getByText('Play Sea-Glass Idol if whispers turn quiet.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Sea-Glass Immunity Idol')).toBeInTheDocument();
    expect(screen.getAllByTestId('leverage-card-item')).toHaveLength(1);
  });

  it('filters the Game Log table by visibility zone', () => {
    render(
      <LedgerPanel
        agents={agents}
        notebooks={notebooks}
        trustEdges={trustEdges}
        cards={cards}
        events={events}
      />,
    );

    expect(screen.getAllByTestId('game-log-row')).toHaveLength(2);

    fireEvent.change(screen.getByLabelText('Zone'), {
      target: { value: 'secret' },
    });

    const rows = screen.getAllByTestId('game-log-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(
      'Victor hides the Sea-Glass Idol near the cove.',
    );
  });
});
