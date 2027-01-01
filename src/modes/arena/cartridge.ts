import outwitIslandRaw from '../../../cartridges/outwit-island.json';
import {
  ScenarioCartridgeSchema,
  type ScenarioCartridge,
} from '../../../cartridges/schema';
import type { LeverageCard } from '../../engine/types';

export const OUTWIT_ISLAND_CARTRIDGE_ID = 'outwit-island' as const;

let cachedOutwitIsland: ScenarioCartridge | null = null;

/**
 * Loads and validates the canonical Mode A ("Outwit Island") scenario cartridge.
 */
export function loadOutwitIslandCartridge(): ScenarioCartridge {
  if (!cachedOutwitIsland) {
    const parsed = ScenarioCartridgeSchema.parse(outwitIslandRaw);
    if (parsed.mode !== 'A') {
      throw new Error(
        `Expected cartridge "${parsed.id}" to target mode "A", received "${parsed.mode}"`,
      );
    }
    cachedOutwitIsland = parsed;
  }
  return cachedOutwitIsland;
}

/**
 * Lists all validated Mode A (Arena) cartridges.
 */
export function listArenaCartridges(): ScenarioCartridge[] {
  return [loadOutwitIslandCartridge()];
}

/**
 * Looks up a Mode A (Arena) cartridge by id.
 */
export function loadArenaCartridge(id: string): ScenarioCartridge {
  const found = listArenaCartridges().find((cartridge) => cartridge.id === id);
  if (!found) {
    throw new Error(`Unknown Arena cartridge "${id}"`);
  }
  return found;
}

/**
 * Instantiates owned starter `LeverageCard` records from a validated cartridge.
 * Cards without an `initialOwnerId` are omitted until discovered/awarded in play.
 */
export function toInitialLeverageCards(
  cartridge: ScenarioCartridge,
): LeverageCard[] {
  return cartridge.leverageCards
    .filter(
      (def): def is typeof def & { initialOwnerId: string } =>
        typeof def.initialOwnerId === 'string' && def.initialOwnerId.length > 0,
    )
    .map((def) => ({
      id: def.id,
      ownerAgentId: def.initialOwnerId,
      kind: def.kind,
      label: def.label,
      charges: def.charges,
      visibility: def.visibility,
      triggerWindow: def.triggerWindow,
      consumedAt: null,
    }));
}
