import {
  createArenaSeason,
  listArenaCartridges,
  loadArenaCartridge,
  stepArenaSlot,
  toInitialLeverageCards,
  type ArenaState,
} from './arena';
import type {
  ModeId,
  ModePlugin,
  ModeRunnerContext,
  ModeStepSummary,
  ScenarioCartridge,
} from './types';

function createPlannedMode(
  id: Exclude<ModeId, 'A'>,
  name: string,
  description: string,
): ModePlugin {
  return {
    id,
    name,
    description,
    status: 'planned',
    listCartridges: () => [],
    loadCartridge: (cartridgeId: string) => {
      throw new Error(
        `Mode "${id}" (${name}) is planned and cannot load cartridge "${cartridgeId}" yet.`,
      );
    },
  };
}

const arenaModePlugin: ModePlugin = {
  id: 'A',
  name: 'Arena',
  description:
    'Competitive social survival simulation with camp beats, off-screen scrambles, hidden idols, and tribal council votes.',
  status: 'ready',
  listCartridges: listArenaCartridges,
  loadCartridge: loadArenaCartridge,
  buildInitialCards: toInitialLeverageCards,
  async stepSlot(
    ctx: ModeRunnerContext & { state?: ArenaState },
  ): Promise<ModeStepSummary> {
    const initialState =
      ctx.state ??
      createArenaSeason({
        seasonId: ctx.seasonId,
        cartridge: ctx.cartridge,
        seed: ctx.seed,
      });
    const result = await stepArenaSlot(initialState, {
      router: ctx.router,
      cartridge: ctx.cartridge,
      forceMock: ctx.forceMock,
    });
    return result.summary;
  },
};

/**
 * Registry of supported game modes (A–E). Mode F is explicitly deferred.
 */
export const MODE_REGISTRY: Readonly<Record<ModeId, ModePlugin>> = {
  A: arenaModePlugin,
  B: createPlannedMode(
    'B',
    'Director',
    'Interactive social sandbox where the user injects plot twists and prompts between autonomous rounds.',
  ),
  C: createPlannedMode(
    'C',
    'Investigator',
    'Mystery and deduction mode with alibis, clues, and scoped witness testimony.',
  ),
  D: createPlannedMode(
    'D',
    'Infiltrator',
    'Hidden-role faction play with asymmetric information and sabotage windows.',
  ),
  E: createPlannedMode(
    'E',
    'Puppet-Master',
    'Behind-the-scenes influence mode steering alliances and leverage from the shadows.',
  ),
};

export function getModePlugin(id: ModeId): ModePlugin {
  const plugin = MODE_REGISTRY[id];
  if (!plugin) {
    throw new Error(`Unsupported mode "${String(id)}"`);
  }
  return plugin;
}

export function listModes(): ModePlugin[] {
  return Object.values(MODE_REGISTRY);
}

export function listAllCartridges(): ScenarioCartridge[] {
  return listModes().flatMap((mode) => mode.listCartridges());
}

export function getCartridgeById(id: string): ScenarioCartridge | null {
  return listAllCartridges().find((cartridge) => cartridge.id === id) ?? null;
}
