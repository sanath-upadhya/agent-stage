import type { LeverageCard } from './types';

export const ANY_TRIGGER_WINDOW = 'any' as const;

/**
 * Checks whether `agentId` is allowed to play `card` during `window`.
 */
export function canPlayCard(
  card: LeverageCard,
  agentId: string,
  window: string,
): boolean {
  if (card.ownerAgentId !== agentId) {
    return false;
  }
  if (card.consumedAt !== null || card.charges <= 0) {
    return false;
  }
  return (
    card.triggerWindow === ANY_TRIGGER_WINDOW || card.triggerWindow === window
  );
}

/**
 * Purely consumes one charge from `card`, setting `consumedAt` when charges reach 0.
 * Throws if the card is already consumed or has no remaining charges.
 */
export function consumeCardCharge(
  card: LeverageCard,
  nowIso: string = new Date().toISOString(),
): LeverageCard {
  if (card.consumedAt !== null || card.charges <= 0) {
    throw new Error(`Card "${card.id}" is already consumed`);
  }
  const nextCharges = card.charges - 1;
  return {
    ...card,
    charges: nextCharges,
    consumedAt: nextCharges === 0 ? nowIso : null,
  };
}

/**
 * Purely transfers ownership of an unconsumed card to `newOwnerId`.
 * Throws if the card is already consumed or `newOwnerId` is empty.
 */
export function transferCard(
  card: LeverageCard,
  newOwnerId: string,
): LeverageCard {
  if (card.consumedAt !== null || card.charges <= 0) {
    throw new Error(`Cannot transfer consumed card "${card.id}"`);
  }
  const trimmedOwner = newOwnerId.trim();
  if (trimmedOwner.length === 0) {
    throw new Error('newOwnerId must be a non-empty string');
  }
  return {
    ...card,
    ownerAgentId: trimmedOwner,
  };
}

/**
 * Filters leverage cards visible to `agentId`:
 * - `public` cards are visible to all agents.
 * - `secret` cards are visible only to `ownerAgentId`.
 */
export function filterVisibleCardsForAgent(
  cards: readonly LeverageCard[],
  agentId: string,
): LeverageCard[] {
  const normalizedAgentId = agentId.trim();
  if (normalizedAgentId.length === 0) {
    return [];
  }
  return cards.filter(
    (card) =>
      card.visibility === 'public' || card.ownerAgentId === normalizedAgentId,
  );
}
