import { z } from 'zod';

export const VisibilityZoneSchema = z.enum(['public', 'witnessed', 'secret']);
export type VisibilityZone = z.infer<typeof VisibilityZoneSchema>;

export const SPECTATOR_AUDIENCE = '__spectator__' as const;
export const PUBLIC_AUDIENCE = '*' as const;

export const EventKindSchema = z.enum([
  'narrative',
  'scramble',
  'vote',
  'elimination',
  'card',
  'cutaway',
  'system',
]);
export type EventKind = z.infer<typeof EventKindSchema>;

export const ActionSlotSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
export type ActionSlot = z.infer<typeof ActionSlotSchema>;

export const EngineEventSchema = z.object({
  seq: z.number().int().optional(),
  round: z.number().int().nonnegative(),
  slot: ActionSlotSchema,
  kind: EventKindSchema,
  zone: VisibilityZoneSchema,
  actorId: z.string().nullable(),
  audienceIds: z.array(z.string()),
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.string().optional(),
});
export type EngineEvent = z.infer<typeof EngineEventSchema>;

export const AgentNotebookSchema = z.object({
  goal: z.string(),
  alliances: z.array(z.string()),
  suspicions: z.array(z.string()),
  recentFacts: z.array(z.string()),
  nextMove: z.string(),
});
export type AgentNotebook = z.infer<typeof AgentNotebookSchema>;

export const AgentNotebookDeltaSchema = z.object({
  goal: z.string().optional(),
  alliances: z.array(z.string()).optional(),
  addAlliances: z.array(z.string()).optional(),
  removeAlliances: z.array(z.string()).optional(),
  suspicions: z.array(z.string()).optional(),
  addSuspicions: z.array(z.string()).optional(),
  removeSuspicions: z.array(z.string()).optional(),
  recentFacts: z.array(z.string()).optional(),
  addRecentFacts: z.array(z.string()).optional(),
  nextMove: z.string().optional(),
});
export type AgentNotebookDelta = z.infer<typeof AgentNotebookDeltaSchema>;

export const TrustEdgeSchema = z.object({
  fromAgentId: z.string().min(1),
  toAgentId: z.string().min(1),
  score: z.number().int().min(-100).max(100),
  updatedRound: z.number().int().nonnegative(),
});
export type TrustEdge = z.infer<typeof TrustEdgeSchema>;
export type TrustMatrix = readonly TrustEdge[];

export const CardVisibilitySchema = z.enum(['public', 'secret']);
export type CardVisibility = z.infer<typeof CardVisibilitySchema>;

export const LeverageCardSchema = z.object({
  id: z.string().min(1),
  ownerAgentId: z.string().min(1),
  kind: z.string().min(1),
  label: z.string().min(1),
  charges: z.number().int().nonnegative(),
  visibility: CardVisibilitySchema,
  triggerWindow: z.string().min(1),
  consumedAt: z.string().nullable(),
});
export type LeverageCard = z.infer<typeof LeverageCardSchema>;

export const VoteMethodSchema = z.enum(['plurality', 'majority']);
export type VoteMethod = z.infer<typeof VoteMethodSchema>;

export const DeadlockRuleSchema = z.enum([
  'rock_draw',
  'fire_making',
  'coin_flip',
]);
export type DeadlockRule = z.infer<typeof DeadlockRuleSchema>;

export const VoteRuleConfigSchema = z.object({
  method: VoteMethodSchema.default('plurality'),
  allowSelfVote: z.boolean().default(false),
  cardNullification: z.boolean().default(true),
  revoteOnTie: z.boolean().default(true),
  deadlock: DeadlockRuleSchema.default('rock_draw'),
  juryVote: z.boolean().default(true),
});
export type VoteRuleConfig = z.infer<typeof VoteRuleConfigSchema>;
