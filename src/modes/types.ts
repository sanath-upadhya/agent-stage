import type { CardVisibility, LeverageCard, VoteRuleConfig } from '../engine/types';
import type { LLMRouter } from '../llm/types';

export type ModeId = 'A' | 'B' | 'C' | 'D' | 'E';

export const MODE_IDS: readonly ModeId[] = ['A', 'B', 'C', 'D', 'E'] as const;

export type ModeStatus = 'ready' | 'planned';

export type ZoneMood = 'day' | 'tension' | 'any';

export interface CartridgeZone {
  id: string;
  label: string;
  mood: ZoneMood;
  /** Normalized horizontal coordinate on the diorama stage (0..100). */
  x: number;
  /** Normalized vertical coordinate on the diorama stage (0..100). */
  y: number;
}

export interface CartridgeCastMember {
  id: string;
  name: string;
  archetype: string;
  bio: string;
  strategyStyle: string;
  catchphrase: string;
  portraitKey: string;
  /** Optional starting trust modifier applied symmetrically/as a baseline bias (-100..100). */
  initialTrustBias?: number;
}

export interface CartridgeCardDef {
  id: string;
  kind: string;
  label: string;
  description: string;
  icon: string;
  charges: number;
  visibility: CardVisibility;
  triggerWindow: string;
  /** Optional cast member id who starts the season holding this card. */
  initialOwnerId?: string;
}

export interface CartridgeTheme {
  dayBackdrop: string;
  nightBackdrop: string;
  accentHex: string;
  accentMutedHex: string;
  emberHex: string;
  panelBg: string;
}

export interface CartridgeFlavor {
  setting: string;
  hostIntro: string;
  eliminationLine: string;
  finalePrompt: string;
  roundLabel: string;
  councilLabel: string;
}

export interface ScenarioCartridge {
  mode: ModeId;
  id: string;
  title: string;
  subtitle: string;
  tagline: string;
  slotLabels: [string, string, string];
  zones: CartridgeZone[];
  cast: CartridgeCastMember[];
  leverageCards: CartridgeCardDef[];
  voteRules: VoteRuleConfig;
  theme: CartridgeTheme;
  flavor: CartridgeFlavor;
}

/**
 * Runtime metadata passed to future mode runner hooks (implemented in Task 2.3).
 */
export interface ModeRunnerContext {
  seasonId: string;
  cartridge: ScenarioCartridge;
  router: LLMRouter;
  seed: number;
  forceMock?: boolean;
}

export interface ModeStepSummary {
  seasonId: string;
  round: number;
  slot: 1 | 2 | 3;
  slotLabel: string;
  completed: boolean;
  winnerId: string | null;
}

export interface ModePlugin {
  readonly id: ModeId;
  readonly name: string;
  readonly description: string;
  readonly status: ModeStatus;
  listCartridges(): ScenarioCartridge[];
  loadCartridge(id: string): ScenarioCartridge;
  /** Optional runner hooks wired by mode implementations (e.g. Mode A in Task 2.3). */
  buildInitialCards?(cartridge: ScenarioCartridge): LeverageCard[];
  stepSlot?(ctx: ModeRunnerContext): Promise<ModeStepSummary>;
}
