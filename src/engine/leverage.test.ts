import { describe, expect, it } from 'vitest';
import type { LeverageCard } from './types';
import {
  ANY_TRIGGER_WINDOW,
  canPlayCard,
  consumeCardCharge,
  filterVisibleCardsForAgent,
  transferCard,
} from './leverage';

function makeCard(overrides: Partial<LeverageCard> = {}): LeverageCard {
  return {
    id: 'card-1',
    ownerAgentId: 'a1',
    kind: 'idol',
    label: 'Hidden Immunity Idol',
    charges: 1,
    visibility: 'secret',
    triggerWindow: 'tribal_before_read',
    consumedAt: null,
    ...overrides,
  };
}

describe('LeverageCard lifecycle', () => {
  it('gates card play by owner, remaining charges, unconsumed status, and trigger window', () => {
    const idol = makeCard();

    expect(canPlayCard(idol, 'a1', 'tribal_before_read')).toBe(true);
    expect(canPlayCard(idol, 'a2', 'tribal_before_read')).toBe(false);
    expect(canPlayCard(idol, 'a1', 'scramble')).toBe(false);

    const anyWindowCard = makeCard({ triggerWindow: ANY_TRIGGER_WINDOW });
    expect(canPlayCard(anyWindowCard, 'a1', 'scramble')).toBe(true);
    expect(canPlayCard(anyWindowCard, 'a1', 'tribal_before_read')).toBe(true);

    const zeroCharge = makeCard({ charges: 0 });
    expect(canPlayCard(zeroCharge, 'a1', 'tribal_before_read')).toBe(false);

    const alreadyConsumed = makeCard({
      consumedAt: '2027-01-01T00:00:00.000Z',
    });
    expect(canPlayCard(alreadyConsumed, 'a1', 'tribal_before_read')).toBe(
      false,
    );
  });

  it('decrements charges and sets consumedAt only when reaching 0', () => {
    const multiCharge = makeCard({ charges: 2 });
    const ts1 = '2027-01-01T10:00:00.000Z';
    const ts2 = '2027-01-01T11:00:00.000Z';

    const afterFirst = consumeCardCharge(multiCharge, ts1);
    expect(afterFirst.charges).toBe(1);
    expect(afterFirst.consumedAt).toBeNull();
    // Original card is never mutated
    expect(multiCharge.charges).toBe(2);

    const afterSecond = consumeCardCharge(afterFirst, ts2);
    expect(afterSecond.charges).toBe(0);
    expect(afterSecond.consumedAt).toBe(ts2);

    expect(() => consumeCardCharge(afterSecond, ts2)).toThrow();
  });

  it('transfers unconsumed cards and blocks transfers of consumed cards', () => {
    const idol = makeCard();
    const transferred = transferCard(idol, 'a2');

    expect(transferred.ownerAgentId).toBe('a2');
    expect(idol.ownerAgentId).toBe('a1');

    const consumed = consumeCardCharge(idol, '2027-01-01T12:00:00.000Z');
    expect(() => transferCard(consumed, 'a2')).toThrow();
    expect(() => transferCard(idol, '   ')).toThrow();
  });

  it('enforces public vs secret card visibility per agent', () => {
    const cards: LeverageCard[] = [
      makeCard({
        id: 'pub-immunity',
        ownerAgentId: 'a1',
        kind: 'immunity',
        visibility: 'public',
      }),
      makeCard({
        id: 'sec-idol-a1',
        ownerAgentId: 'a1',
        kind: 'idol',
        visibility: 'secret',
      }),
      makeCard({
        id: 'sec-extra-a2',
        ownerAgentId: 'a2',
        kind: 'extra_vote',
        visibility: 'secret',
      }),
    ];

    expect(filterVisibleCardsForAgent(cards, 'a1').map((c) => c.id)).toEqual([
      'pub-immunity',
      'sec-idol-a1',
    ]);
    expect(filterVisibleCardsForAgent(cards, 'a2').map((c) => c.id)).toEqual([
      'pub-immunity',
      'sec-extra-a2',
    ]);
    expect(filterVisibleCardsForAgent(cards, 'a3').map((c) => c.id)).toEqual([
      'pub-immunity',
    ]);
    expect(filterVisibleCardsForAgent(cards, '')).toEqual([]);
  });
});
