import {
  PUBLIC_AUDIENCE,
  SPECTATOR_AUDIENCE,
  type EngineEvent,
  type VisibilityZone,
} from './types';

export type ZoneGatedEvent = Pick<
  EngineEvent,
  'zone' | 'actorId' | 'audienceIds'
>;

function isReservedAudienceToken(value: string): boolean {
  return value === SPECTATOR_AUDIENCE || value === PUBLIC_AUDIENCE;
}

/**
 * Strictly determines whether a specific agent is allowed to observe an event.
 * - `public`: visible to all valid agents.
 * - `witnessed`: visible iff `actorId === agentId` or `audienceIds` explicitly includes `agentId`.
 * - `secret`: visible iff `actorId === agentId` or `audienceIds` explicitly includes `agentId`.
 * Reserved tokens (`__spectator__`, `*`) never grant access to an agent.
 */
export function canAgentViewEvent(
  event: ZoneGatedEvent,
  agentId: string,
): boolean {
  const normalizedAgentId = agentId.trim();
  if (normalizedAgentId.length === 0 || isReservedAudienceToken(normalizedAgentId)) {
    return false;
  }

  if (event.zone === 'public') {
    return true;
  }

  if (event.actorId === normalizedAgentId) {
    return true;
  }

  return event.audienceIds.includes(normalizedAgentId);
}

/**
 * Filters a list of events to only those observable by the given agent.
 */
export function filterEventsForAgent<T extends ZoneGatedEvent>(
  events: readonly T[],
  agentId: string,
): T[] {
  return events.filter((event) => canAgentViewEvent(event, agentId));
}

/**
 * Filters events for the omniscient spectator UI (optionally scoped to one or more zones).
 */
export function filterEventsForSpectator<T extends Pick<EngineEvent, 'zone'>>(
  events: readonly T[],
  zoneFilter?: VisibilityZone | readonly VisibilityZone[],
): T[] {
  if (zoneFilter === undefined) {
    return events.slice();
  }

  if (typeof zoneFilter === 'string') {
    return events.filter((event) => event.zone === zoneFilter);
  }

  const allowed = new Set<VisibilityZone>(zoneFilter);
  return events.filter((event) => allowed.has(event.zone));
}

/**
 * Normalizes and validates an event's audience list for a given visibility zone.
 * - `public`: always returns `['*']`.
 * - `witnessed` / `secret`: rejects wildcard `'*'` and reserved actor tokens,
 *   deduplicates actor + observer IDs, and requires at least one valid agent recipient.
 *   An empty `observerIds` list stays scoped to `[actorId]`.
 */
export function normalizeAudience(
  zone: VisibilityZone,
  actorId: string | null,
  observerIds: readonly string[] = [],
): string[] {
  if (zone === 'public') {
    return [PUBLIC_AUDIENCE];
  }

  const cleanedActor = actorId === null ? null : actorId.trim();
  if (cleanedActor !== null && cleanedActor.length > 0 && isReservedAudienceToken(cleanedActor)) {
    throw new Error(`Reserved audience token "${cleanedActor}" cannot be used as actorId`);
  }

  const audience: string[] = [];
  const seen = new Set<string>();

  const addAgent = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      audience.push(id);
    }
  };

  if (cleanedActor !== null && cleanedActor.length > 0) {
    addAgent(cleanedActor);
  }

  for (const rawId of observerIds) {
    const id = rawId.trim();
    if (id.length === 0) {
      continue;
    }
    if (id === PUBLIC_AUDIENCE) {
      throw new Error(`Wildcard audience "${PUBLIC_AUDIENCE}" is not allowed in "${zone}" zone`);
    }
    if (id === SPECTATOR_AUDIENCE) {
      // Spectator marker never grants access to agents and is omitted from agent audience lists.
      continue;
    }
    addAgent(id);
  }

  if (audience.length === 0) {
    throw new Error(
      `Events in "${zone}" zone require a valid actorId or at least one observerId`,
    );
  }

  return audience;
}
