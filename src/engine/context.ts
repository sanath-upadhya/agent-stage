import { filterVisibleCardsForAgent } from './leverage';
import {
  NOTEBOOK_TOKEN_BUDGET,
  compactNotebook,
  createEmptyNotebook,
  estimateNotebookTokens,
} from './memory';
import {
  PUBLIC_AUDIENCE,
  SPECTATOR_AUDIENCE,
  type ActionSlot,
  type AgentNotebook,
  type EngineEvent,
  type LeverageCard,
  type TrustMatrix,
} from './types';
import { filterEventsForAgent } from './zones';

export const DEFAULT_RECENT_EVENT_LIMIT = 8;

export type AgentStatus = 'active' | 'eliminated' | 'jury';

export interface AgentSummary {
  id: string;
  name: string;
  archetype: string;
  status: AgentStatus;
  personaSummary: string;
}

export interface AgentTrustView {
  toAgentId: string;
  toAgentName: string;
  score: number;
}

export interface AgentContextView {
  round: number;
  slot: ActionSlot;
  agent: AgentSummary;
  activeAgents: AgentSummary[];
  eliminatedAgents: AgentSummary[];
  notebook: AgentNotebook;
  notebookTokenEstimate: number;
  trustScores: AgentTrustView[];
  visibleCards: LeverageCard[];
  visibleEvents: EngineEvent[];
}

export interface BuildAgentContextParams {
  agentId: string;
  round: number;
  slot: ActionSlot;
  agents: readonly AgentSummary[];
  events: readonly EngineEvent[];
  cards: readonly LeverageCard[];
  trustEdges: TrustMatrix;
  notebook?: AgentNotebook;
  recentEventLimit?: number;
  notebookMaxTokens?: number;
}

export interface BuildScrambleContextParams {
  round: number;
  slot?: ActionSlot;
  agents: readonly AgentSummary[];
  events: readonly EngineEvent[];
  cards: readonly LeverageCard[];
  trustEdges: TrustMatrix;
  notebooks: Readonly<Record<string, AgentNotebook>>;
  locations?: readonly string[];
  scenarioPremise?: string;
  recentEventLimit?: number;
  notebookMaxTokens?: number;
}

export interface ScrambleAgentScope {
  agent: AgentSummary;
  notebook: AgentNotebook;
  notebookTokenEstimate: number;
  trustScores: AgentTrustView[];
  privateCards: LeverageCard[];
  privateEvents: EngineEvent[];
  contextView: AgentContextView;
}

export interface ScrambleContext {
  round: number;
  slot: ActionSlot;
  scenarioPremise?: string;
  locations: string[];
  activeAgents: AgentSummary[];
  eliminatedAgents: AgentSummary[];
  publicEvents: EngineEvent[];
  publicCards: LeverageCard[];
  agentViews: Record<string, AgentContextView>;
  agentScopes: ScrambleAgentScope[];
  promptText: string;
}

function resolveEventLimit(limit?: number): number {
  if (limit === undefined) {
    return DEFAULT_RECENT_EVENT_LIMIT;
  }
  if (!Number.isFinite(limit)) {
    return DEFAULT_RECENT_EVENT_LIMIT;
  }
  return Math.max(0, Math.floor(limit));
}

function resolveNotebookBudget(maxTokens?: number): number {
  if (maxTokens === undefined || !Number.isFinite(maxTokens)) {
    return NOTEBOOK_TOKEN_BUDGET;
  }
  return Math.min(NOTEBOOK_TOKEN_BUDGET, Math.max(0, Math.floor(maxTokens)));
}

function takeRecent<T>(items: readonly T[], limit: number): T[] {
  if (limit <= 0 || items.length === 0) {
    return [];
  }
  return items.length > limit ? items.slice(-limit) : items.slice();
}

function formatTrustSigned(score: number): string {
  return score > 0 ? `+${score}` : String(score);
}

function formatEventPayloadSummary(
  payload: Readonly<Record<string, unknown>>,
): string {
  const parts: string[] = [];

  if (typeof payload.location === 'string' && payload.location.trim().length > 0) {
    parts.push(`@${payload.location.trim()}`);
  }
  if (typeof payload.summary === 'string' && payload.summary.trim().length > 0) {
    parts.push(payload.summary.trim());
  } else if (typeof payload.text === 'string' && payload.text.trim().length > 0) {
    parts.push(payload.text.trim());
  } else if (typeof payload.line === 'string' && payload.line.trim().length > 0) {
    parts.push(`"${payload.line.trim()}"`);
  } else if (typeof payload.note === 'string' && payload.note.trim().length > 0) {
    parts.push(payload.note.trim());
  }

  if (Array.isArray(payload.quotes) && payload.quotes.length > 0) {
    const quoteSnippets: string[] = [];
    for (const item of payload.quotes.slice(0, 2)) {
      if (typeof item === 'object' && item !== null) {
        const rec = item as Record<string, unknown>;
        if (typeof rec.speakerId === 'string' && typeof rec.line === 'string') {
          quoteSnippets.push(`${rec.speakerId}: "${rec.line.trim()}"`);
        }
      }
    }
    if (quoteSnippets.length > 0) {
      parts.push(quoteSnippets.join(' | '));
    }
  }

  if (parts.length > 0) {
    return parts.join(' — ');
  }

  const raw = JSON.stringify(payload);
  return raw.length > 160 ? `${raw.slice(0, 157)}...` : raw;
}

function formatEventLine(
  event: EngineEvent,
  nameById: ReadonlyMap<string, string>,
): string {
  const actorLabel =
    event.actorId === null
      ? 'system'
      : (nameById.get(event.actorId) ?? event.actorId);
  const audienceTag =
    event.zone === 'public'
      ? ''
      : ` [audience: ${event.audienceIds
          .filter((id) => id !== PUBLIC_AUDIENCE && id !== SPECTATOR_AUDIENCE)
          .map((id) => nameById.get(id) ?? id)
          .join(', ')}]`;
  const summary = formatEventPayloadSummary(event.payload);
  return `- [R${event.round} S${event.slot} | ${event.zone} | ${event.kind}] ${actorLabel}${audienceTag}: ${summary}`;
}

function formatCardLine(
  card: LeverageCard,
  nameById: ReadonlyMap<string, string>,
): string {
  const ownerName = nameById.get(card.ownerAgentId) ?? card.ownerAgentId;
  const status =
    card.consumedAt !== null || card.charges <= 0
      ? 'consumed'
      : `charges:${card.charges}`;
  return `- [${card.id}] ${card.label} (kind:${card.kind}, owner:${ownerName}/${card.ownerAgentId}, vis:${card.visibility}, ${status}, window:${card.triggerWindow})`;
}

function formatNotebookLines(notebook: AgentNotebook): string[] {
  const lines: string[] = [];
  lines.push(`Goal: ${notebook.goal || '(none)'}`);
  lines.push(
    `Alliances: ${notebook.alliances.length > 0 ? notebook.alliances.join('; ') : '(none)'}`,
  );
  lines.push(
    `Suspicions: ${notebook.suspicions.length > 0 ? notebook.suspicions.join('; ') : '(none)'}`,
  );
  lines.push(
    `Recent Facts: ${notebook.recentFacts.length > 0 ? notebook.recentFacts.join('; ') : '(none)'}`,
  );
  lines.push(`Next Move: ${notebook.nextMove || '(none)'}`);
  return lines;
}

/**
 * Assembles a strictly zone-gated context view for a single agent.
 * - Filters `events` via `filterEventsForAgent` (never leaks other agents' secret/unwitnessed events).
 * - Filters `cards` via `filterVisibleCardsForAgent` (hides other agents' secret cards).
 * - Compacts the agent's O(1) notebook to `<= 250` tokens via `compactNotebook`.
 * - Includes only outgoing directed trust scores (`fromAgentId === agentId`) to active players.
 */
export function buildAgentContextView(
  params: BuildAgentContextParams,
): AgentContextView {
  const agent = params.agents.find((a) => a.id === params.agentId);
  if (!agent) {
    throw new Error(`Agent "${params.agentId}" not found in agents list`);
  }

  const activeAgents = params.agents.filter((a) => a.status === 'active');
  const eliminatedAgents = params.agents.filter((a) => a.status !== 'active');

  const activeOtherIds = new Set(
    activeAgents.filter((a) => a.id !== agent.id).map((a) => a.id),
  );
  const nameById = new Map(params.agents.map((a) => [a.id, a.name]));

  // Strict zone-gated event filtering before applying recency window
  const allVisibleEvents = filterEventsForAgent(params.events, agent.id);
  const visibleEvents = takeRecent(
    allVisibleEvents,
    resolveEventLimit(params.recentEventLimit),
  );

  // Strict card visibility filtering
  const visibleCards = filterVisibleCardsForAgent(params.cards, agent.id);

  // O(1) compacted notebook strictly <= 250 tokens
  const maxTokens = resolveNotebookBudget(params.notebookMaxTokens);
  const notebook = compactNotebook(
    params.notebook ?? createEmptyNotebook(),
    maxTokens,
  );
  const notebookTokenEstimate = estimateNotebookTokens(notebook);

  // Outgoing directed trust scores ONLY (fromAgentId === agentId) to active players
  const seenTargets = new Set<string>();
  const trustScores: AgentTrustView[] = [];
  for (const edge of params.trustEdges) {
    if (
      edge.fromAgentId === agent.id &&
      activeOtherIds.has(edge.toAgentId) &&
      !seenTargets.has(edge.toAgentId)
    ) {
      seenTargets.add(edge.toAgentId);
      trustScores.push({
        toAgentId: edge.toAgentId,
        toAgentName: nameById.get(edge.toAgentId) ?? edge.toAgentId,
        score: edge.score,
      });
    }
  }
  trustScores.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.toAgentId.localeCompare(b.toAgentId);
  });

  return {
    round: params.round,
    slot: params.slot,
    agent,
    activeAgents,
    eliminatedAgents,
    notebook,
    notebookTokenEstimate,
    trustScores,
    visibleCards,
    visibleEvents,
  };
}

/**
 * Formats a single agent's zone-gated `AgentContextView` into a compact,
 * token-efficient text block reusable across Mode A/B/C–E prompt builders.
 */
export function formatAgentContextText(view: AgentContextView): string {
  const nameById = new Map<string, string>();
  for (const a of view.activeAgents) {
    nameById.set(a.id, a.name);
  }
  for (const a of view.eliminatedAgents) {
    nameById.set(a.id, a.name);
  }
  nameById.set(view.agent.id, view.agent.name);

  const lines: string[] = [
    `## Agent Perspective: ${view.agent.name} (${view.agent.id})`,
    `Round ${view.round} · Slot ${view.slot} | Archetype: ${view.agent.archetype} | Status: ${view.agent.status}`,
    `Persona: ${view.agent.personaSummary}`,
    '',
    `Active Cast (${view.activeAgents.length}): ${view.activeAgents
      .map((a) => `${a.name} (${a.id})`)
      .join(', ')}`,
  ];

  if (view.eliminatedAgents.length > 0) {
    lines.push(
      `Out of Play: ${view.eliminatedAgents
        .map((a) => `${a.name} (${a.id}, ${a.status})`)
        .join(', ')}`,
    );
  }

  lines.push('', `### Private Notebook (~${view.notebookTokenEstimate} tok)`);
  lines.push(...formatNotebookLines(view.notebook));

  lines.push('', '### Outgoing Trust (to active cast)');
  if (view.trustScores.length === 0) {
    lines.push('- (neutral / no trust edges yet)');
  } else {
    lines.push(
      `- ${view.trustScores
        .map((t) => `${t.toAgentName} (${t.toAgentId}): ${formatTrustSigned(t.score)}`)
        .join(' | ')}`,
    );
  }

  lines.push('', '### Visible Leverage Cards');
  if (view.visibleCards.length === 0) {
    lines.push('- (none)');
  } else {
    for (const card of view.visibleCards) {
      lines.push(formatCardLine(card, nameById));
    }
  }

  lines.push('', '### Visible Recent Events');
  if (view.visibleEvents.length === 0) {
    lines.push('- (none)');
  } else {
    for (const event of view.visibleEvents) {
      lines.push(formatEventLine(event, nameById));
    }
  }

  return lines.join('\n');
}

/**
 * Builds a compact, structured prompt payload for all active agents participating in
 * the single-call off-screen scramble slot.
 * Shared public knowledge appears once at the top; each agent's private knowledge
 * (notebook, outgoing trust, secret cards, witnessed/secret events) is explicitly
 * isolated inside its own scoped block so the LLM respects information boundaries.
 */
export function buildScrambleContext(
  params: BuildScrambleContextParams,
): ScrambleContext {
  const slot: ActionSlot = params.slot ?? 2;
  const eventLimit = resolveEventLimit(params.recentEventLimit);
  const activeAgents = params.agents.filter((a) => a.status === 'active');
  const eliminatedAgents = params.agents.filter((a) => a.status !== 'active');
  const locations = (params.locations ?? [])
    .map((loc) => loc.trim())
    .filter((loc) => loc.length > 0);

  const nameById = new Map(params.agents.map((a) => [a.id, a.name]));

  const publicEvents = takeRecent(
    params.events.filter((event) => event.zone === 'public'),
    eventLimit,
  );
  const publicCards = params.cards.filter((card) => card.visibility === 'public');

  const agentViews: Record<string, AgentContextView> = {};
  const agentScopes: ScrambleAgentScope[] = [];

  for (const agent of activeAgents) {
    const view = buildAgentContextView({
      agentId: agent.id,
      round: params.round,
      slot,
      agents: params.agents,
      events: params.events,
      cards: params.cards,
      trustEdges: params.trustEdges,
      notebook: params.notebooks[agent.id],
      recentEventLimit: eventLimit,
      notebookMaxTokens: params.notebookMaxTokens,
    });
    agentViews[agent.id] = view;

    const privateCards = view.visibleCards.filter(
      (card) => card.visibility === 'secret' && card.ownerAgentId === agent.id,
    );
    const privateEvents = view.visibleEvents.filter(
      (event) => event.zone !== 'public',
    );

    agentScopes.push({
      agent,
      notebook: view.notebook,
      notebookTokenEstimate: view.notebookTokenEstimate,
      trustScores: view.trustScores,
      privateCards,
      privateEvents,
      contextView: view,
    });
  }

  const sections: string[] = [
    `# OFF-SCREEN SCRAMBLE CONTEXT — Round ${params.round}, Slot ${slot}`,
  ];

  if (params.scenarioPremise && params.scenarioPremise.trim().length > 0) {
    sections.push(`Premise: ${params.scenarioPremise.trim()}`);
  }

  if (locations.length > 0) {
    sections.push(`Locations: ${locations.join(', ')}`);
  }

  sections.push(
    '',
    '## SHARED PUBLIC CONTEXT (known to all active agents)',
    'Active Cast:',
    ...(activeAgents.length > 0
      ? activeAgents.map(
          (a) => `- ${a.id} | ${a.name} (${a.archetype}): ${a.personaSummary}`,
        )
      : ['- (none)']),
  );

  if (eliminatedAgents.length > 0) {
    sections.push(
      'Eliminated / Jury (MUST NOT participate in conversations, card actions, trust deltas, notebook updates, or cutaways):',
      `- ${eliminatedAgents.map((a) => `${a.id} (${a.name}, ${a.status})`).join(', ')}`,
    );
  }

  sections.push('Public Leverage Cards:');
  if (publicCards.length === 0) {
    sections.push('- (none)');
  } else {
    for (const card of publicCards) {
      sections.push(formatCardLine(card, nameById));
    }
  }

  sections.push('Recent Public Events:');
  if (publicEvents.length === 0) {
    sections.push('- (none)');
  } else {
    for (const event of publicEvents) {
      sections.push(formatEventLine(event, nameById));
    }
  }

  sections.push(
    '',
    '## AGENT PRIVATE SCOPES (STRICT INFORMATION BOUNDARIES)',
    'Each agent may ONLY reason over SHARED PUBLIC CONTEXT plus their OWN PRIVATE SCOPE below. Never let Agent X reference secrets, private cards, or unwitnessed events from Agent Y.',
  );

  for (const scope of agentScopes) {
    sections.push(
      '',
      `=== PRIVATE SCOPE: ${scope.agent.name} (${scope.agent.id}) [ONLY ${scope.agent.id} KNOWS THIS] ===`,
      `Notebook (~${scope.notebookTokenEstimate} tok):`,
      ...formatNotebookLines(scope.notebook).map((line) => `  ${line}`),
      `Outgoing Trust: ${
        scope.trustScores.length > 0
          ? scope.trustScores
              .map(
                (t) =>
                  `${t.toAgentName} (${t.toAgentId}): ${formatTrustSigned(t.score)}`,
              )
              .join(' | ')
          : '(neutral)'
      }`,
      'Secret Cards Owned:',
      ...(scope.privateCards.length > 0
        ? scope.privateCards.map((card) => `  ${formatCardLine(card, nameById)}`)
        : ['  - (none)']),
      'Private / Witnessed Events Known to This Agent:',
      ...(scope.privateEvents.length > 0
        ? scope.privateEvents.map((ev) => `  ${formatEventLine(ev, nameById)}`)
        : ['  - (none)']),
      `=== END PRIVATE SCOPE: ${scope.agent.id} ===`,
    );
  }

  return {
    round: params.round,
    slot,
    scenarioPremise: params.scenarioPremise,
    locations,
    activeAgents,
    eliminatedAgents,
    publicEvents,
    publicCards,
    agentViews,
    agentScopes,
    promptText: sections.join('\n'),
  };
}
