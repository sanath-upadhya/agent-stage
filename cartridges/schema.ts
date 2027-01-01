import { z } from 'zod';
import {
  CardVisibilitySchema,
  VoteRuleConfigSchema,
} from '../src/engine/types';

export const ModeIdSchema = z.enum(['A', 'B', 'C', 'D', 'E']);
export type ModeId = z.infer<typeof ModeIdSchema>;

export const ZoneMoodSchema = z.enum(['day', 'tension', 'any']);
export type ZoneMood = z.infer<typeof ZoneMoodSchema>;

const HexColorSchema = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'Must be a valid hex color');

export const CartridgeZoneSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  mood: ZoneMoodSchema,
  x: z.number().finite().min(0).max(100),
  y: z.number().finite().min(0).max(100),
});
export type CartridgeZone = z.infer<typeof CartridgeZoneSchema>;

export const CartridgeCastMemberSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  archetype: z.string().min(1),
  bio: z.string().min(1),
  strategyStyle: z.string().min(1),
  catchphrase: z.string().min(1),
  portraitKey: z.string().min(1),
  initialTrustBias: z.number().int().min(-100).max(100).optional(),
});
export type CartridgeCastMember = z.infer<typeof CartridgeCastMemberSchema>;

export const CartridgeCardDefSchema = z.object({
  id: z.string().min(1),
  kind: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1),
  icon: z.string().min(1),
  charges: z.number().int().min(1),
  visibility: CardVisibilitySchema,
  triggerWindow: z.string().min(1),
  initialOwnerId: z.string().min(1).optional(),
});
export type CartridgeCardDef = z.infer<typeof CartridgeCardDefSchema>;

export const CartridgeThemeSchema = z.object({
  dayBackdrop: z.string().min(1),
  nightBackdrop: z.string().min(1),
  accentHex: HexColorSchema,
  accentMutedHex: HexColorSchema,
  emberHex: HexColorSchema,
  panelBg: z.string().min(1),
});
export type CartridgeTheme = z.infer<typeof CartridgeThemeSchema>;

export const CartridgeFlavorSchema = z.object({
  setting: z.string().min(1),
  hostIntro: z.string().min(1),
  eliminationLine: z.string().min(1),
  finalePrompt: z.string().min(1),
  roundLabel: z.string().min(1),
  councilLabel: z.string().min(1),
});
export type CartridgeFlavor = z.infer<typeof CartridgeFlavorSchema>;

export const MIN_CARTRIDGE_CAST_SIZE = 4;

export const ScenarioCartridgeSchema = z
  .object({
    mode: ModeIdSchema,
    id: z.string().min(1),
    title: z.string().min(1),
    subtitle: z.string().min(1),
    tagline: z.string().min(1),
    slotLabels: z.tuple([
      z.string().min(1),
      z.string().min(1),
      z.string().min(1),
    ]),
    zones: z.array(CartridgeZoneSchema).min(1),
    cast: z
      .array(CartridgeCastMemberSchema)
      .min(
        MIN_CARTRIDGE_CAST_SIZE,
        `Cartridge must have at least ${MIN_CARTRIDGE_CAST_SIZE} cast members`,
      ),
    leverageCards: z.array(CartridgeCardDefSchema),
    voteRules: VoteRuleConfigSchema,
    theme: CartridgeThemeSchema,
    flavor: CartridgeFlavorSchema,
  })
  .superRefine((cartridge, ctx) => {
    const castIds = new Set<string>();
    for (const [index, member] of cartridge.cast.entries()) {
      if (castIds.has(member.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['cast', index, 'id'],
          message: `Duplicate cast member id "${member.id}"`,
        });
      }
      castIds.add(member.id);
    }

    const zoneIds = new Set<string>();
    for (const [index, zone] of cartridge.zones.entries()) {
      if (zoneIds.has(zone.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['zones', index, 'id'],
          message: `Duplicate zone id "${zone.id}"`,
        });
      }
      zoneIds.add(zone.id);
    }

    const cardIds = new Set<string>();
    for (const [index, card] of cartridge.leverageCards.entries()) {
      if (cardIds.has(card.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['leverageCards', index, 'id'],
          message: `Duplicate leverage card id "${card.id}"`,
        });
      }
      cardIds.add(card.id);

      if (card.initialOwnerId !== undefined && !castIds.has(card.initialOwnerId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['leverageCards', index, 'initialOwnerId'],
          message: `Card "${card.id}" references unknown initialOwnerId "${card.initialOwnerId}"`,
        });
      }
    }
  });

export type ScenarioCartridge = z.infer<typeof ScenarioCartridgeSchema>;

/**
 * Parses and strictly validates raw cartridge data against `ScenarioCartridgeSchema`.
 */
export function parseCartridge(raw: unknown): ScenarioCartridge {
  return ScenarioCartridgeSchema.parse(raw);
}
