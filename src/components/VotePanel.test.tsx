import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineEvent, LeverageCard } from '@/engine/types';
import { VotePanel, type VotePanelAgent } from './VotePanel';

afterEach(() => {
  cleanup();
});

const agents: VotePanelAgent[] = [
  { id: 'maya', name: 'Maya Chen', archetype: 'Strategist', status: 'active' },
  {
    id: 'victor',
    name: 'Victor Hale',
    archetype: 'Villain',
    status: 'active',
  },
  {
    id: 'devon',
    name: 'Devon Brooks',
    archetype: 'Loyalist',
    status: 'eliminated',
    eliminatedRound: 1,
  },
  {
    id: 'chloe',
    name: 'Chloe Park',
    archetype: 'Social Butterfly',
    status: 'jury',
    eliminatedRound: 2,
  },
  {
    id: 'tomas',
    name: 'Tomas Vega',
    archetype: 'Wildcard',
    status: 'active',
  },
];

const cards: LeverageCard[] = [
  {
    id: 'idol-banyan',
    ownerAgentId: 'maya',
    kind: 'idol',
    label: 'Banyan Immunity Idol',
    charges: 0,
    visibility: 'secret',
    triggerWindow: 'tribal_vote',
    consumedAt: '2027-01-01T12:00:00.000Z',
  },
];

function buildMultiRoundEvents(): EngineEvent[] {
  return [
    // Round 1: Idol nullification + Extra Vote + Blocked Voter + Elimination
    {
      seq: 10,
      round: 1,
      slot: 3,
      kind: 'card',
      zone: 'public',
      actorId: 'maya',
      audienceIds: ['*'],
      payload: {
        action: 'play_tribal_card',
        cardId: 'idol-banyan',
        cardKind: 'idol',
        cardLabel: 'Banyan Immunity Idol',
        targetAgentId: 'maya',
        summary: 'Maya Chen stands and plays Banyan Immunity Idol!',
      },
    },
    {
      seq: 11,
      round: 1,
      slot: 3,
      kind: 'vote',
      zone: 'public',
      actorId: null,
      audienceIds: ['*'],
      payload: {
        isRevote: false,
        status: 'eliminated',
        tally: { devon: 2 },
        rawTally: { maya: 2, devon: 2 },
        nullifiedVotesFor: { maya: 2 },
        blockedVoterIds: ['tomas'],
        extraVoteVoterIds: ['maya'],
        tiedIds: [],
        consumedCardIds: ['idol-banyan'],
        deadlockMethod: null,
        voteOrder: [
          { voterId: 'devon', targetId: 'maya', nullified: true },
          { voterId: 'victor', targetId: 'maya', nullified: true },
          { voterId: 'maya', targetId: 'devon', nullified: false },
          { voterId: 'maya', targetId: 'devon', nullified: false },
        ],
        summary: 'Round 1 Tribal Council ballots tallied after idol play.',
      },
    },
    {
      seq: 12,
      round: 1,
      slot: 3,
      kind: 'elimination',
      zone: 'public',
      actorId: 'devon',
      audienceIds: ['*'],
      payload: {
        eliminatedId: 'devon',
        eliminatedName: 'Devon Brooks',
        nextStatus: 'eliminated',
        round: 1,
        method: 'vote',
        eliminationLine: 'The tribe has spoken.',
      },
    },

    // Round 2: Tie -> Revote -> Deadlock resolved via rock_draw + Jury Member
    {
      seq: 20,
      round: 2,
      slot: 3,
      kind: 'vote',
      zone: 'public',
      actorId: null,
      audienceIds: ['*'],
      payload: {
        isRevote: false,
        status: 'tie_revote',
        tally: { victor: 2, chloe: 2 },
        rawTally: { victor: 2, chloe: 2 },
        nullifiedVotesFor: {},
        blockedVoterIds: [],
        extraVoteVoterIds: [],
        tiedIds: ['victor', 'chloe'],
        consumedCardIds: [],
        deadlockMethod: null,
        voteOrder: [
          { voterId: 'maya', targetId: 'victor', nullified: false },
          { voterId: 'chloe', targetId: 'victor', nullified: false },
          { voterId: 'victor', targetId: 'chloe', nullified: false },
          { voterId: 'tomas', targetId: 'chloe', nullified: false },
        ],
        summary: 'Initial Round 2 vote ends in a 2-2 tie.',
      },
    },
    {
      seq: 21,
      round: 2,
      slot: 3,
      kind: 'vote',
      zone: 'public',
      actorId: null,
      audienceIds: ['*'],
      payload: {
        isRevote: true,
        status: 'deadlock_resolved',
        tally: { victor: 1, chloe: 1 },
        rawTally: { victor: 1, chloe: 1 },
        nullifiedVotesFor: {},
        blockedVoterIds: [],
        extraVoteVoterIds: [],
        tiedIds: ['victor', 'chloe'],
        consumedCardIds: [],
        deadlockMethod: 'rock_draw',
        voteOrder: [
          { voterId: 'maya', targetId: 'victor', nullified: false },
          { voterId: 'tomas', targetId: 'chloe', nullified: false },
        ],
        summary: 'Revote remained deadlocked — resolved via rock_draw.',
      },
    },
    {
      seq: 22,
      round: 2,
      slot: 3,
      kind: 'elimination',
      zone: 'public',
      actorId: 'chloe',
      audienceIds: ['*'],
      payload: {
        eliminatedId: 'chloe',
        eliminatedName: 'Chloe Park',
        nextStatus: 'jury',
        round: 2,
        method: 'rock_draw',
        eliminationLine: 'Drawn to the jury bench.',
      },
    },
  ];
}

describe('VotePanel', () => {
  it('renders empty state before any Tribal Council vote events exist', () => {
    render(
      <VotePanel
        events={[]}
        agents={agents}
        currentRound={1}
        currentSlot={2}
      />,
    );

    expect(
      screen.getByText(/no tribal council ballots cast yet/i),
    ).toBeInTheDocument();
  });

  it('defaults to the latest round and reveals tie_revote, deadlock method badge, and Jury Member outcome via Reveal All', () => {
    render(
      <VotePanel
        events={buildMultiRoundEvents()}
        agents={agents}
        cards={cards}
        currentRound={2}
        currentSlot={3}
      />,
    );

    // Defaults to Round 2 (6 total ballots: 4 initial + 2 revote), starting at Ballot 1 of 6
    expect(screen.getByText('Ballot 1 of 6')).toBeInTheDocument();
    expect(screen.queryByTestId('council-outcome-banner')).not.toBeInTheDocument();

    // Step one ballot forward with Reveal Next
    fireEvent.click(screen.getByRole('button', { name: /reveal next/i }));
    expect(screen.getByText('Ballot 2 of 6')).toBeInTheDocument();
    expect(screen.getAllByTestId('revealed-ballot-item')).toHaveLength(2);

    // Reveal All unveils the tie_revote banner, rock_draw deadlock badge, and Jury Member outcome
    fireEvent.click(screen.getByRole('button', { name: /reveal all/i }));
    expect(screen.getByText('Ballot 6 of 6')).toBeInTheDocument();
    expect(screen.getAllByTestId('revealed-ballot-item')).toHaveLength(6);

    expect(screen.getByTestId('tie-revote-banner')).toHaveTextContent(
      /tie vote — revote triggered/i,
    );
    const deadlockBanner = screen.getByTestId('deadlock-banner');
    expect(deadlockBanner).toHaveAttribute('data-deadlock-method', 'rock_draw');
    expect(deadlockBanner).toHaveTextContent(/rock draw/i);

    const outcome = screen.getByTestId('council-outcome-banner');
    expect(outcome).toHaveTextContent('Chloe Park');
    expect(outcome).toHaveTextContent('Voted Out');
    expect(outcome).toHaveTextContent('Jury Member');
  });

  it('switches to a past council via the round selector and renders NULLIFIED stamps, blocked voters, extra votes, and consumed cards', () => {
    render(
      <VotePanel
        events={buildMultiRoundEvents()}
        agents={agents}
        cards={cards}
        currentRound={2}
        currentSlot={3}
      />,
    );

    // Select past Round 1
    fireEvent.change(screen.getByLabelText(/select council round/i), {
      target: { value: '1' },
    });

    expect(screen.getByText('Ballot 1 of 4')).toBeInTheDocument();

    // First ballot in Round 1 targets Maya and is nullified by Banyan Immunity Idol
    expect(screen.getByTestId('featured-parchment-ballot')).toHaveAttribute(
      'data-nullified',
      'true',
    );
    expect(screen.getByTestId('nullified-stamp')).toHaveTextContent(
      /nullified/i,
    );

    // Pre-vote modifiers display consumed card, blocked voter, and extra vote
    expect(screen.getByTestId('consumed-card-play')).toHaveTextContent(
      'Banyan Immunity Idol',
    );
    expect(screen.getByTestId('blocked-voter-badge')).toHaveTextContent(
      'Vote Blocked: Tomas Vega',
    );
    expect(screen.getByTestId('extra-vote-badge')).toHaveTextContent(
      'Extra Vote: Maya Chen',
    );

    // Advance sequentially to Ballot 3 (non-nullified vote for Devon)
    fireEvent.click(screen.getByRole('button', { name: /reveal next/i }));
    expect(screen.getByText('Ballot 2 of 4')).toBeInTheDocument();
    expect(screen.getByTestId('nullified-stamp')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /reveal next/i }));
    expect(screen.getByText('Ballot 3 of 4')).toBeInTheDocument();
    expect(screen.getByTestId('featured-parchment-ballot')).toHaveAttribute(
      'data-nullified',
      'false',
    );
    expect(screen.queryByTestId('nullified-stamp')).not.toBeInTheDocument();

    // Reveal final extra-vote ballot (#4) to see Devon eliminated
    fireEvent.click(screen.getByRole('button', { name: /reveal next/i }));
    expect(screen.getByText('Ballot 4 of 4')).toBeInTheDocument();
    expect(screen.getByTestId('council-outcome-banner')).toHaveTextContent(
      'Devon Brooks',
    );
  });
});
