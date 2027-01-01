import { z } from 'zod';
import {
  DEFAULT_RECENT_EVENT_LIMIT,
  buildAgentContextView,
  buildScrambleContext,
  type AgentContextView,
  type AgentSummary,
  type ScrambleContext,
} from '../../engine/context';
import { canPlayCard } from '../../engine/leverage';
import { buildScramblePrompts } from '../../engine/scramble';
import type {
  AgentNotebook,
  EngineEvent,
  LeverageCard,
  TrustMatrix,
  VoteRuleConfig,
} from '../../engine/types';
import type { ScenarioCartridge } from '../types';

export const TRIBAL_VOTE_TRIGGER_WINDOW = 'tribal_vote' as const;

export interface PromptPair {
  systemPrompt: string;
  userPrompt: string;
}

// ---------------------------------------------------------------------------
// Strict Zod Output Schemas (Slot 1, Slot 3, Finale Jury)
// ---------------------------------------------------------------------------

export const CampCutawaySchema = z.object({
  agentId: z.string().min(1),
  line: z.string().min(1),
  mood: z.string().min(1).optional(),
});
export type CampCutaway = z.infer<typeof CampCutawaySchema>;

export const CampClueFindSchema = z.object({
  finderId: z.string().min(1),
  location: z.string().min(1),
  clueText: z.string().min(1),
});
export type CampClueFind = z.infer<typeof CampClueFindSchema>;

export const CampSlotOutputSchema = z.object({
  challengeTitle: z.string().min(1),
  challengeSummary: z.string().min(1),
  campSummary: z.string().min(1),
  location: z.string().min(1).optional(),
  immuneAgentId: z.string().min(1),
  idolClue: CampClueFindSchema.nullable().optional(),
  cutaways: z.array(CampCutawaySchema),
});
export type CampSlotOutput = z.infer<typeof CampSlotOutputSchema>;

export const TribalBallotDecisionSchema = z.object({
  voterId: z.string().min(1),
  targetId: z.string().min(1),
  isExtraVote: z.boolean().optional(),
  rationale: z.string().min(1).optional(),
});
export type TribalBallotDecision = z.infer<typeof TribalBallotDecisionSchema>;

export const TribalCardPlayDecisionSchema = z.object({
  cardId: z.string().min(1),
  actorId: z.string().min(1),
  targetId: z.string().min(1).optional(),
  note: z.string().min(1).optional(),
});
export type TribalCardPlayDecision = z.infer<
  typeof TribalCardPlayDecisionSchema
>;

export const TribalDecisionOutputSchema = z.object({
  councilSummary: z.string().min(1).optional(),
  playedCards: z.array(TribalCardPlayDecisionSchema),
  ballots: z.array(TribalBallotDecisionSchema),
  cutaways: z.array(CampCutawaySchema),
});
export type TribalDecisionOutput = z.infer<typeof TribalDecisionOutputSchema>;

export const JuryBallotDecisionSchema = z.object({
  jurorId: z.string().min(1),
  finalistId: z.string().min(1),
  speech: z.string().min(1).optional(),
});
export type JuryBallotDecision = z.infer<typeof JuryBallotDecisionSchema>;

export const JuryDecisionOutputSchema = z.object({
  finaleSummary: z.string().min(1).optional(),
  ballots: z.array(JuryBallotDecisionSchema),
});
export type JuryDecisionOutput = z.infer<typeof JuryDecisionOutputSchema>;

// ---------------------------------------------------------------------------
// Internal formatting helpers (token-bounded & zone-safe)
// ---------------------------------------------------------------------------

function takeRecent<T>(items: readonly T[], limit: number): T[] {
  const safeLimit = Math.max(0, Math.floor(limit));
  if (safeLimit === 0 || items.length === 0) {
    return [];
  }
  return items.length > safeLimit ? items.slice(-safeLimit) : items.slice();
}

function summarizePayload(payload: Readonly<Record<string, unknown>>): string {
  for (const key of ['summary', 'challengeSummary', 'campSummary', 'text', 'line', 'note']) {
    const val = payload[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  const raw = JSON.stringify(payload);
  return raw.length > 140 ? `${raw.slice(0, 137)}...` : raw;
}

function formatPublicEventLine(
  event: EngineEvent,
  nameById: ReadonlyMap<string, string>,
): string {
  const actor =
    event.actorId === null
      ? 'system'
      : (nameById.get(event.actorId) ?? event.actorId);
  return `- [R${event.round} S${event.slot} | ${event.kind}] ${actor}: ${summarizePayload(event.payload)}`;
}

function formatSignedTrust(score: number): string {
  return score > 0 ? `+${score}` : String(score);
}

function formatCompactNotebook(view: AgentContextView): string[] {
  const nb = view.notebook;
  return [
    `  Goal: ${nb.goal || '(none)'}`,
    `  Alliances: ${nb.alliances.length > 0 ? nb.alliances.join('; ') : '(none)'}`,
    `  Suspicions: ${nb.suspicions.length > 0 ? nb.suspicions.join('; ') : '(none)'}`,
    `  Recent Facts: ${nb.recentFacts.length > 0 ? nb.recentFacts.join('; ') : '(none)'}`,
    `  Next Move: ${nb.nextMove || '(none)'}`,
  ];
}

// ---------------------------------------------------------------------------
// Slot 1: Camp & Immunity Prompt Builder
// ---------------------------------------------------------------------------

export interface BuildCampImmunityPromptParams {
  round: number;
  cartridge: ScenarioCartridge;
  agents: readonly AgentSummary[];
  events: readonly EngineEvent[];
  cards: readonly LeverageCard[];
  recentEventLimit?: number;
}

/**
 * Builds Slot 1 (Camp & Immunity) prompts using ONLY public camp knowledge
 * so secret events and secret leverage cards are never exposed in public narrative.
 */
export function buildCampImmunityPrompt(
  params: BuildCampImmunityPromptParams,
): PromptPair {
  const eventLimit = params.recentEventLimit ?? DEFAULT_RECENT_EVENT_LIMIT;
  const activeAgents = params.agents.filter((a) => a.status === 'active');
  const outAgents = params.agents.filter((a) => a.status !== 'active');
  const nameById = new Map(params.agents.map((a) => [a.id, a.name]));

  const publicEvents = takeRecent(
    params.events.filter((e) => e.zone === 'public'),
    eventLimit,
  );
  const publicCards = params.cards.filter(
    (c) => c.visibility === 'public' && c.consumedAt === null && c.charges > 0,
  );
  const dayZones = params.cartridge.zones
    .filter((z) => z.mood !== 'tension')
    .map((z) => z.label);

  const systemPrompt = [
    `You are the showrunner for "${params.cartridge.title}" (${params.cartridge.subtitle}), resolving Slot 1: ${params.cartridge.slotLabels[0]}.`,
    `Setting: ${params.cartridge.flavor.setting}`,
    'RULES:',
    '- Return ONLY a single valid JSON object matching CampSlotOutputSchema:',
    '  { challengeTitle, challengeSummary, campSummary, location?, immuneAgentId, idolClue?, cutaways }.',
    '- immuneAgentId MUST be one of the ACTIVE castaway IDs listed below.',
    '- idolClue is optional (set null if no clue is found). If present, finderId MUST be an ACTIVE castaway ID and represents a secret discovery only that castaway knows.',
    '- cutaways: 1–2 short, in-character confessional quotes (1–2 sentences) from ACTIVE castaways.',
    '- Keep prose punchy, theatrical, and grounded only in public camp facts.',
  ].join('\n');

  const lines: string[] = [
    `# ${params.cartridge.flavor.roundLabel} ${params.round} — Slot 1: ${params.cartridge.slotLabels[0]}`,
    `Available Day Locations: ${dayZones.join(', ') || 'Campfire'}`,
    '',
    `Active Castaways (${activeAgents.length}):`,
    ...activeAgents.map(
      (a) => `- ${a.id} | ${a.name} (${a.archetype}): ${a.personaSummary}`,
    ),
  ];

  if (outAgents.length > 0) {
    lines.push(
      '',
      `Out of Play: ${outAgents.map((a) => `${a.name} (${a.id}, ${a.status})`).join(', ')}`,
    );
  }

  if (publicCards.length > 0) {
    lines.push(
      '',
      'Public Leverage Cards in Play:',
      ...publicCards.map(
        (c) =>
          `- [${c.id}] ${c.label} (${c.kind}, owner: ${nameById.get(c.ownerAgentId) ?? c.ownerAgentId})`,
      ),
    );
  }

  lines.push('', 'Recent Public Camp History:');
  if (publicEvents.length === 0) {
    lines.push('- Opening day at camp.');
  } else {
    for (const event of publicEvents) {
      lines.push(formatPublicEventLine(event, nameById));
    }
  }

  lines.push(
    '',
    'Generate the camp life beat, the immunity challenge winner (immuneAgentId), optional secret idol clue, and 1–2 cutaways as JSON.',
  );

  return {
    systemPrompt,
    userPrompt: lines.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// Slot 2: Off-Screen Scramble Prompt Builder (delegates to buildScrambleContext)
// ---------------------------------------------------------------------------

export interface BuildArenaScramblePromptParams {
  round: number;
  cartridge: ScenarioCartridge;
  agents: readonly AgentSummary[];
  events: readonly EngineEvent[];
  cards: readonly LeverageCard[];
  trustEdges: TrustMatrix;
  notebooks: Readonly<Record<string, AgentNotebook>>;
  immuneAgentId: string | null;
  recentEventLimit?: number;
  notebookMaxTokens?: number;
}

export interface ArenaScramblePromptBundle extends PromptPair {
  context: ScrambleContext;
  scenarioPremise: string;
  locations: string[];
}

/**
 * Builds Slot 2 (Off-Screen Scramble) context and prompts for Mode A,
 * delegating strict per-agent information-zone isolation to `buildScrambleContext`.
 */
export function buildArenaScramblePrompt(
  params: BuildArenaScramblePromptParams,
): ArenaScramblePromptBundle {
  const nameById = new Map(params.agents.map((a) => [a.id, a.name]));
  const immuneLine = params.immuneAgentId
    ? `${nameById.get(params.immuneAgentId) ?? params.immuneAgentId} (${params.immuneAgentId}) wears the Immunity Necklace and cannot be voted out tonight.`
    : 'No player holds individual immunity tonight.';
  const scenarioPremise = `${params.cartridge.title} (${params.cartridge.flavor.setting}). ${immuneLine} ${params.cartridge.flavor.councilLabel} happens next slot.`;
  const locations = params.cartridge.zones.map((z) => z.label);

  const context = buildScrambleContext({
    round: params.round,
    slot: 2,
    agents: params.agents,
    events: params.events,
    cards: params.cards,
    trustEdges: params.trustEdges,
    notebooks: params.notebooks,
    locations,
    scenarioPremise,
    recentEventLimit: params.recentEventLimit,
    notebookMaxTokens: params.notebookMaxTokens,
  });

  const { systemPrompt, userPrompt } = buildScramblePrompts(context);

  return {
    context,
    scenarioPremise,
    locations,
    systemPrompt,
    userPrompt,
  };
}

// ---------------------------------------------------------------------------
// Slot 3: Tribal Council Vote Prompt Builder (strictly zone-gated per voter)
// ---------------------------------------------------------------------------

export interface BuildTribalVotePromptParams {
  round: number;
  cartridge: ScenarioCartridge;
  agents: readonly AgentSummary[];
  events: readonly EngineEvent[];
  cards: readonly LeverageCard[];
  trustEdges: TrustMatrix;
  notebooks: Readonly<Record<string, AgentNotebook>>;
  voteRules: VoteRuleConfig;
  immuneAgentId: string | null;
  eligibleVoterIds: readonly string[];
  eligibleTargetIds: readonly string[];
  isRevote?: boolean;
  tiedIds?: readonly string[];
  recentEventLimit?: number;
  notebookMaxTokens?: number;
}

export interface TribalVotePromptBundle extends PromptPair {
  agentViews: Record<string, AgentContextView>;
}

/**
 * Builds Slot 3 (Tribal Council) vote & leverage-card decision prompts.
 * Strictly zone-gates every active player's private scope via `buildAgentContextView`.
 */
export function buildTribalVotePrompt(
  params: BuildTribalVotePromptParams,
): TribalVotePromptBundle {
  const eventLimit = params.recentEventLimit ?? DEFAULT_RECENT_EVENT_LIMIT;
  const activeAgents = params.agents.filter((a) => a.status === 'active');
  const outAgents = params.agents.filter((a) => a.status !== 'active');
  const nameById = new Map(params.agents.map((a) => [a.id, a.name]));
  const immuneSet = new Set(params.immuneAgentId ? [params.immuneAgentId] : []);

  const publicEvents = takeRecent(
    params.events.filter((e) => e.zone === 'public'),
    eventLimit,
  );
  const publicCards = params.cards.filter(
    (c) => c.visibility === 'public' && c.consumedAt === null && c.charges > 0,
  );

  const agentViews: Record<string, AgentContextView> = {};
  for (const agent of activeAgents) {
    agentViews[agent.id] = buildAgentContextView({
      agentId: agent.id,
      round: params.round,
      slot: 3,
      agents: params.agents,
      events: params.events,
      cards: params.cards,
      trustEdges: params.trustEdges,
      notebook: params.notebooks[agent.id],
      recentEventLimit: eventLimit,
      notebookMaxTokens: params.notebookMaxTokens,
    });
  }

  const validTargets = params.eligibleTargetIds.filter(
    (id) => !immuneSet.has(id),
  );

  const systemPrompt = [
    `You are resolving Slot 3 (${params.cartridge.flavor.councilLabel}) for "${params.cartridge.title}".`,
    'STRICT INFORMATION-ZONE ISOLATION:',
    '- Each castaway decides their card play and ballot using ONLY SHARED PUBLIC CONTEXT plus their OWN PRIVATE SCOPE.',
    '- NEVER let a castaway play a card they do not own or react to another player’s unrevealed secret card or unwitnessed conversation.',
    'VOTING RULES:',
    `- Method: ${params.voteRules.method} | Self-vote allowed: ${params.voteRules.allowSelfVote ? 'yes' : 'no'} | Card nullification: ${params.voteRules.cardNullification ? 'yes' : 'no'} | Revote on tie: ${params.voteRules.revoteOnTie ? 'yes' : 'no'} | Deadlock: ${params.voteRules.deadlock}.`,
    params.isRevote
      ? '- THIS IS A TIE REVOTE: no new cards may be played (playedCards must be []). Only eligible revote voters may cast one ballot targeting one of the tied candidates.'
      : '- Card plays allowed before votes are read: "idol" / "immunity" (optional targetId defaults to actorId), "extra_vote" (allows a second ballot with isExtraVote: true), "block_vote" (requires targetId of an eligible voter).',
    '- Every eligible voter MUST cast exactly one normal ballot for a valid non-immune target.',
    '- Return ONLY valid JSON matching TribalDecisionOutputSchema: { councilSummary?, playedCards, ballots, cutaways }.',
  ].join('\n');

  const lines: string[] = [
    `# ${params.cartridge.flavor.roundLabel} ${params.round} — ${params.cartridge.flavor.councilLabel}${params.isRevote ? ' (TIE REVOTE)' : ''}`,
    `Eligible Voters (${params.eligibleVoterIds.length}): ${params.eligibleVoterIds.map((id) => `${nameById.get(id) ?? id} (${id})`).join(', ')}`,
    `Eligible Non-Immune Targets (${validTargets.length}): ${validTargets.map((id) => `${nameById.get(id) ?? id} (${id})`).join(', ')}`,
    `Individual Immunity: ${params.immuneAgentId ? `${nameById.get(params.immuneAgentId) ?? params.immuneAgentId} (${params.immuneAgentId})` : '(none)'}`,
  ];

  if (params.isRevote && params.tiedIds && params.tiedIds.length > 0) {
    lines.push(
      `Tied Candidates: ${params.tiedIds.map((id) => `${nameById.get(id) ?? id} (${id})`).join(', ')}`,
    );
  }

  if (outAgents.length > 0) {
    lines.push(
      `Eliminated / Jury: ${outAgents.map((a) => `${a.name} (${a.id}, ${a.status})`).join(', ')}`,
    );
  }

  if (publicCards.length > 0) {
    lines.push(
      '',
      'Public Active Cards:',
      ...publicCards.map(
        (c) =>
          `- [${c.id}] ${c.label} (${c.kind}, owner: ${c.ownerAgentId}, charges: ${c.charges})`,
      ),
    );
  }

  lines.push('', 'Recent Public Events:');
  if (publicEvents.length === 0) {
    lines.push('- (none)');
  } else {
    for (const event of publicEvents) {
      lines.push(formatPublicEventLine(event, nameById));
    }
  }

  lines.push(
    '',
    '## ACTIVE CAST PRIVATE SCOPES (STRICT INFORMATION BOUNDARIES)',
  );

  for (const agent of activeAgents) {
    const view = agentViews[agent.id]!;
    const playableOwnedCards = params.isRevote
      ? []
      : view.visibleCards.filter((card) =>
          canPlayCard(card, agent.id, TRIBAL_VOTE_TRIGGER_WINDOW),
        );
    const privateEvents = view.visibleEvents.filter((e) => e.zone !== 'public');

    lines.push(
      '',
      `=== PRIVATE SCOPE: ${agent.name} (${agent.id}) ===`,
      `Archetype: ${agent.archetype} | Persona: ${agent.personaSummary}`,
      `Notebook (~${view.notebookTokenEstimate} tok):`,
      ...formatCompactNotebook(view),
      `Outgoing Trust: ${
        view.trustScores.length > 0
          ? view.trustScores
              .map((t) => `${t.toAgentName} (${t.toAgentId}): ${formatSignedTrust(t.score)}`)
              .join(' | ')
          : '(neutral)'
      }`,
      'Playable Tribal Cards Owned:',
      ...(playableOwnedCards.length > 0
        ? playableOwnedCards.map(
            (c) =>
              `  - [${c.id}] ${c.label} (kind:${c.kind}, vis:${c.visibility}, charges:${c.charges})`,
          )
        : ['  - (none)']),
      'Private / Witnessed Events Known:',
      ...(privateEvents.length > 0
        ? privateEvents.map(
            (e) =>
              `  - [R${e.round} S${e.slot} | ${e.zone} | ${e.kind}] ${summarizePayload(e.payload)}`,
          )
        : ['  - (none)']),
      `=== END PRIVATE SCOPE: ${agent.id} ===`,
    );
  }

  lines.push(
    '',
    'Decide any legal tribal card plays and every eligible voter’s ballot now. Respond ONLY with valid JSON.',
  );

  return {
    systemPrompt,
    userPrompt: lines.join('\n'),
    agentViews,
  };
}

// ---------------------------------------------------------------------------
// Finale: Jury Vote Prompt Builder
// ---------------------------------------------------------------------------

export interface BuildJuryVotePromptParams {
  round: number;
  cartridge: ScenarioCartridge;
  agents: readonly AgentSummary[];
  events: readonly EngineEvent[];
  cards: readonly LeverageCard[];
  trustEdges: TrustMatrix;
  notebooks: Readonly<Record<string, AgentNotebook>>;
  jurorIds: readonly string[];
  finalistIds: readonly string[];
  recentEventLimit?: number;
  notebookMaxTokens?: number;
}

export interface JuryVotePromptBundle extends PromptPair {
  jurorViews: Record<string, AgentContextView>;
}

/**
 * Builds the Final Tribal Council Jury Vote prompt where eliminated jury members
 * cast winning votes for one of the remaining finalists.
 */
export function buildJuryVotePrompt(
  params: BuildJuryVotePromptParams,
): JuryVotePromptBundle {
  const eventLimit = params.recentEventLimit ?? DEFAULT_RECENT_EVENT_LIMIT;
  const agentById = new Map(params.agents.map((a) => [a.id, a]));
  const nameById = new Map(params.agents.map((a) => [a.id, a.name]));

  const finalists = params.finalistIds
    .map((id) => agentById.get(id))
    .filter((a): a is AgentSummary => a !== undefined);
  const jurors = params.jurorIds
    .map((id) => agentById.get(id))
    .filter((a): a is AgentSummary => a !== undefined);

  const publicEvents = takeRecent(
    params.events.filter(
      (e) =>
        e.zone === 'public' &&
        (e.kind === 'elimination' || e.kind === 'vote' || e.kind === 'narrative'),
    ),
    eventLimit,
  );

  const jurorViews: Record<string, AgentContextView> = {};
  for (const juror of jurors) {
    jurorViews[juror.id] = buildAgentContextView({
      agentId: juror.id,
      round: params.round,
      slot: 3,
      agents: params.agents,
      events: params.events,
      cards: params.cards,
      trustEdges: params.trustEdges,
      notebook: params.notebooks[juror.id],
      recentEventLimit: eventLimit,
      notebookMaxTokens: params.notebookMaxTokens,
    });
  }

  const systemPrompt = [
    `You are resolving the Final Tribal Council Jury Vote for "${params.cartridge.title}".`,
    params.cartridge.flavor.finalePrompt,
    'RULES:',
    '- Every juror listed MUST cast exactly one winning vote for one of the FINALISTS.',
    '- Each juror decides using their own notebook, relationships/trust with the finalists, and public season history.',
    '- Return ONLY valid JSON matching JuryDecisionOutputSchema: { finaleSummary?, ballots: [{ jurorId, finalistId, speech? }] }.',
  ].join('\n');

  const lines: string[] = [
    `# FINAL TRIBAL COUNCIL — ${params.cartridge.title}`,
    '',
    `Finalists (${finalists.length}):`,
    ...finalists.map(
      (f) => `- ${f.id} | ${f.name} (${f.archetype}): ${f.personaSummary}`,
    ),
    '',
    'Key Public Season History:',
    ...(publicEvents.length > 0
      ? publicEvents.map((e) => formatPublicEventLine(e, nameById))
      : ['- The castaways fought through camp challenges and shifting alliances to reach the finale.']),
    '',
    `## JURY PERSPECTIVES (${jurors.length} jurors)`,
  ];

  for (const juror of jurors) {
    const view = jurorViews[juror.id]!;
    const finalistTrust = params.finalistIds.map((fid) => {
      const entry = view.trustScores.find((t) => t.toAgentId === fid);
      const score = entry?.score ?? 0;
      return `${nameById.get(fid) ?? fid} (${fid}): ${formatSignedTrust(score)}`;
    });

    lines.push(
      '',
      `=== JUROR: ${juror.name} (${juror.id}, ${juror.archetype}) ===`,
      `Trust in Finalists: ${finalistTrust.join(' | ')}`,
      `Notebook (~${view.notebookTokenEstimate} tok):`,
      ...formatCompactNotebook(view),
      `=== END JUROR: ${juror.id} ===`,
    );
  }

  lines.push(
    '',
    'Cast every juror’s winning vote for one finalist and include a crisp 1-sentence speech. Respond ONLY with valid JSON.',
  );

  return {
    systemPrompt,
    userPrompt: lines.join('\n'),
    jurorViews,
  };
}
