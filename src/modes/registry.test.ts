import { describe, expect, it } from 'vitest';
import outwitIslandRaw from '../../cartridges/outwit-island.json';
import {
  MIN_CARTRIDGE_CAST_SIZE,
  ScenarioCartridgeSchema,
  parseCartridge,
} from '../../cartridges/schema';
import {
  OUTWIT_ISLAND_CARTRIDGE_ID,
  loadArenaCartridge,
  loadOutwitIslandCartridge,
  toInitialLeverageCards,
} from './arena/cartridge';
import {
  MODE_REGISTRY,
  getCartridgeById,
  getModePlugin,
  listAllCartridges,
  listModes,
} from './registry';
import { MODE_IDS, type ModeId } from './types';

function cloneOutwit(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(outwitIslandRaw)) as Record<string, unknown>;
}

describe('ScenarioCartridgeSchema & outwit-island.json', () => {
  it('loads and validates outwit-island.json strictly', () => {
    const cartridge = loadOutwitIslandCartridge();

    expect(cartridge.id).toBe(OUTWIT_ISLAND_CARTRIDGE_ID);
    expect(cartridge.mode).toBe('A');
    expect(cartridge.title).toBe('Outwit Island');
    expect(cartridge.slotLabels).toEqual([
      'Camp & Immunity',
      'Off-Screen Scramble',
      'Tribal Council',
    ]);
    expect(cartridge.cast).toHaveLength(8);
    expect(cartridge.zones.length).toBeGreaterThanOrEqual(6);
    expect(cartridge.leverageCards.length).toBeGreaterThanOrEqual(4);
    expect(cartridge.voteRules).toEqual({
      method: 'plurality',
      allowSelfVote: false,
      cardNullification: true,
      revoteOnTie: true,
      deadlock: 'rock_draw',
      juryVote: true,
    });
    expect(cartridge.theme.dayBackdrop).toBe('/design/camp-day.jpg');
    expect(cartridge.theme.nightBackdrop).toBe('/design/tribal-night.jpg');
    expect(cartridge.theme.accentHex).toBe('#E59A38');
    expect(cartridge.theme.emberHex).toBe('#C95F2B');
  });

  it('has unique IDs, normalized 0..100 coordinates, and valid initialOwnerIds', () => {
    const cartridge = parseCartridge(outwitIslandRaw);
    const castIds = new Set(cartridge.cast.map((m) => m.id));
    const zoneIds = new Set(cartridge.zones.map((z) => z.id));
    const cardIds = new Set(cartridge.leverageCards.map((c) => c.id));

    expect(castIds.size).toBe(cartridge.cast.length);
    expect(zoneIds.size).toBe(cartridge.zones.length);
    expect(cardIds.size).toBe(cartridge.leverageCards.length);

    for (const zone of cartridge.zones) {
      expect(zone.x).toBeGreaterThanOrEqual(0);
      expect(zone.x).toBeLessThanOrEqual(100);
      expect(zone.y).toBeGreaterThanOrEqual(0);
      expect(zone.y).toBeLessThanOrEqual(100);
    }

    for (const card of cartridge.leverageCards) {
      if (card.initialOwnerId !== undefined) {
        expect(castIds.has(card.initialOwnerId)).toBe(true);
      }
    }
  });

  it('rejects duplicate cast member IDs', () => {
    const invalid = cloneOutwit();
    const cast = invalid.cast as Array<Record<string, unknown>>;
    cast[1] = { ...cast[1], id: cast[0].id };

    const result = ScenarioCartridgeSchema.safeParse(invalid);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes('Duplicate cast member id'))).toBe(
        true,
      );
    }
  });

  it('rejects duplicate zone IDs', () => {
    const invalid = cloneOutwit();
    const zones = invalid.zones as Array<Record<string, unknown>>;
    zones[1] = { ...zones[1], id: zones[0].id };

    const result = ScenarioCartridgeSchema.safeParse(invalid);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes('Duplicate zone id'))).toBe(true);
    }
  });

  it('rejects duplicate leverage card IDs', () => {
    const invalid = cloneOutwit();
    const cards = invalid.leverageCards as Array<Record<string, unknown>>;
    cards[1] = { ...cards[1], id: cards[0].id };

    const result = ScenarioCartridgeSchema.safeParse(invalid);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes('Duplicate leverage card id'))).toBe(
        true,
      );
    }
  });

  it('rejects cast sizes smaller than the minimum', () => {
    const invalid = cloneOutwit();
    invalid.cast = (invalid.cast as Array<Record<string, unknown>>).slice(
      0,
      MIN_CARTRIDGE_CAST_SIZE - 1,
    );
    invalid.leverageCards = [];

    const result = ScenarioCartridgeSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it('rejects out-of-range diorama coordinates', () => {
    const invalid = cloneOutwit();
    const zones = invalid.zones as Array<Record<string, unknown>>;
    zones[0] = { ...zones[0], x: 101 };
    zones[1] = { ...zones[1], y: -5 };

    const result = ScenarioCartridgeSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it('rejects leverage cards whose initialOwnerId does not exist in cast', () => {
    const invalid = cloneOutwit();
    const cards = invalid.leverageCards as Array<Record<string, unknown>>;
    cards[0] = { ...cards[0], initialOwnerId: 'ghost-player' };

    const result = ScenarioCartridgeSchema.safeParse(invalid);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes('ghost-player'))).toBe(true);
    }
  });

  it('rejects deferred mode F', () => {
    const invalid = cloneOutwit();
    invalid.mode = 'F';

    const result = ScenarioCartridgeSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it('converts starter cards into LeverageCard runtime records', () => {
    const cartridge = loadOutwitIslandCartridge();
    const cards = toInitialLeverageCards(cartridge);

    expect(cards.length).toBeGreaterThanOrEqual(4);
    for (const card of cards) {
      expect(card.consumedAt).toBeNull();
      expect(card.charges).toBeGreaterThanOrEqual(1);
      expect(card.ownerAgentId.length).toBeGreaterThan(0);
    }
  });
});

describe('Mode plugin registry', () => {
  it('registers Modes A through E and excludes Mode F', () => {
    const modes = listModes();
    expect(modes.map((m) => m.id)).toEqual([...MODE_IDS]);
    expect(Object.keys(MODE_REGISTRY)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect('F' in MODE_REGISTRY).toBe(false);
  });

  it('marks Mode A as ready and Modes B–E as planned', () => {
    expect(getModePlugin('A').status).toBe('ready');
    for (const id of ['B', 'C', 'D', 'E'] as ModeId[]) {
      const plugin = getModePlugin(id);
      expect(plugin.status).toBe('planned');
      expect(plugin.listCartridges()).toEqual([]);
      expect(() => plugin.loadCartridge('anything')).toThrow(/planned/i);
    }
  });

  it('lists and resolves the Outwit Island cartridge through the registry', () => {
    const all = listAllCartridges();
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(OUTWIT_ISLAND_CARTRIDGE_ID);

    expect(getCartridgeById(OUTWIT_ISLAND_CARTRIDGE_ID)?.title).toBe('Outwit Island');
    expect(getCartridgeById('does-not-exist')).toBeNull();
    expect(() => loadArenaCartridge('unknown')).toThrow(/Unknown Arena cartridge/);
  });
});
