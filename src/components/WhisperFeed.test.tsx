import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineEvent } from '@/engine/types';
import { WhisperFeed } from './WhisperFeed';

afterEach(() => {
  cleanup();
});

const SAMPLE_AGENTS = [
  { id: 'maya', name: 'Maya Chen', archetype: 'Strategist' },
  { id: 'devon', name: 'Devon Brooks', archetype: 'Loyalist' },
  { id: 'victor', name: 'Victor Hale', archetype: 'Villain' },
];

const SAMPLE_EVENTS: EngineEvent[] = [
  {
    seq: 1,
    round: 1,
    slot: 1,
    kind: 'narrative',
    zone: 'public',
    actorId: 'maya',
    audienceIds: ['*'],
    payload: {
      challengeTitle: 'Ember Balance Beam',
      summary: 'Maya wins immunity at the beach challenge.',
      location: 'Campfire',
    },
  },
  {
    seq: 2,
    round: 1,
    slot: 2,
    kind: 'scramble',
    zone: 'witnessed',
    actorId: 'devon',
    audienceIds: ['devon', 'maya', 'victor'],
    payload: {
      location: 'Water Well',
      participantIds: ['devon', 'maya'],
      witnessIds: ['victor'],
      summary: 'Devon and Maya whisper near the water well while Victor listens.',
      quotes: [
        { speakerId: 'devon', line: 'Are we locked in for tonight?' },
        { speakerId: 'maya', line: 'Keep your voice down—check the trees.' },
      ],
    },
  },
  {
    seq: 3,
    round: 1,
    slot: 2,
    kind: 'card',
    zone: 'secret',
    actorId: 'victor',
    audienceIds: ['victor', '__spectator__'],
    payload: {
      action: 'clue_found',
      location: 'Beach Cove',
      summary: 'Victor pockets a weathered idol clue.',
      clueText: 'Search beneath the tide-line stones before sundown.',
    },
  },
  {
    seq: 4,
    round: 1,
    slot: 2,
    kind: 'cutaway',
    zone: 'secret',
    actorId: 'maya',
    audienceIds: ['maya', '__spectator__'],
    payload: {
      line: 'Nobody realizes I already have the numbers for a blindside.',
      mood: 'calculating',
    },
  },
];

describe('WhisperFeed', () => {
  it('filters events accurately across All, Public, Witnessed, Secret, and Cutaways', () => {
    render(<WhisperFeed events={SAMPLE_EVENTS} agents={SAMPLE_AGENTS} />);

    // Default: All (4 items)
    expect(screen.getAllByTestId('whisper-feed-item')).toHaveLength(4);
    expect(screen.getByText('PUBLIC')).toBeInTheDocument();
    expect(screen.getByText('WITNESSED')).toBeInTheDocument();
    expect(screen.getByText('SECRET')).toBeInTheDocument();
    expect(screen.getByText('CONFESSIONAL')).toBeInTheDocument();

    // Public filter
    fireEvent.click(screen.getByRole('button', { name: /^Public/i }));
    const publicItems = screen.getAllByTestId('whisper-feed-item');
    expect(publicItems).toHaveLength(1);
    expect(publicItems[0]).toHaveAttribute('data-zone', 'public');
    expect(
      screen.getByText(/Maya wins immunity at the beach challenge/i),
    ).toBeInTheDocument();

    // Witnessed filter
    fireEvent.click(screen.getByRole('button', { name: /^Witnessed/i }));
    const witnessedItems = screen.getAllByTestId('whisper-feed-item');
    expect(witnessedItems).toHaveLength(1);
    expect(witnessedItems[0]).toHaveAttribute('data-zone', 'witnessed');
    expect(
      screen.getByText(/Devon and Maya whisper near the water well/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Overheard by: Victor Hale/i)).toBeInTheDocument();

    // Secret filter (includes secret card clue + secret cutaway)
    fireEvent.click(screen.getByRole('button', { name: /^Secret/i }));
    const secretItems = screen.getAllByTestId('whisper-feed-item');
    expect(secretItems).toHaveLength(2);
    expect(
      secretItems.every((item) => item.getAttribute('data-zone') === 'secret'),
    ).toBe(true);

    // Cutaways filter
    fireEvent.click(screen.getByRole('button', { name: /^Cutaways/i }));
    const cutawayItems = screen.getAllByTestId('whisper-feed-item');
    expect(cutawayItems).toHaveLength(1);
    expect(cutawayItems[0]).toHaveAttribute('data-kind', 'cutaway');
    expect(
      screen.getByText(/already have the numbers for a blindside/i),
    ).toBeInTheDocument();

    // Back to All
    fireEvent.click(screen.getByRole('button', { name: /^All/i }));
    expect(screen.getAllByTestId('whisper-feed-item')).toHaveLength(4);
  });
});
