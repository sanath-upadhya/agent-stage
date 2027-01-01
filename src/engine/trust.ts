import type { TrustEdge, TrustMatrix } from './types';

export const TRUST_MIN = -100;
export const TRUST_MAX = 100;

/**
 * Clamps a numeric trust score to the inclusive integer range [-100, +100].
 */
export function clampTrust(score: number): number {
  if (!Number.isFinite(score)) {
    throw new RangeError('Trust score must be a finite number');
  }
  const rounded = Math.round(score);
  const clamped = Math.max(TRUST_MIN, Math.min(TRUST_MAX, rounded));
  return clamped === 0 ? 0 : clamped;
}

/**
 * Returns the directed trust score from `fromId` to `toId`, or `defaultScore` if absent.
 */
export function getTrustScore(
  edges: TrustMatrix,
  fromId: string,
  toId: string,
  defaultScore = 0,
): number {
  if (fromId === toId) {
    return defaultScore;
  }
  const edge = edges.find(
    (e) => e.fromAgentId === fromId && e.toAgentId === toId,
  );
  return edge ? edge.score : defaultScore;
}

/**
 * Computes the updated directed trust edge after applying `delta` in `round`.
 * Pure function: does not mutate `edges`. Ignores self-edges by returning `null`.
 */
export function applyTrustDelta(
  edges: TrustMatrix,
  fromId: string,
  toId: string,
  delta: number,
  round: number,
): TrustEdge | null {
  if (fromId === toId) {
    return null;
  }
  const currentScore = getTrustScore(edges, fromId, toId, 0);
  return {
    fromAgentId: fromId,
    toAgentId: toId,
    score: clampTrust(currentScore + delta),
    updatedRound: round,
  };
}

/**
 * Returns a new trust matrix with `edge` inserted or updated.
 * Ignores self-edges.
 */
export function upsertTrustEdge(
  edges: TrustMatrix,
  edge: TrustEdge,
): TrustEdge[] {
  if (edge.fromAgentId === edge.toAgentId) {
    return edges.slice();
  }
  const normalized: TrustEdge = {
    ...edge,
    score: clampTrust(edge.score),
  };
  let replaced = false;
  const next = edges.map((existing) => {
    if (
      existing.fromAgentId === normalized.fromAgentId &&
      existing.toAgentId === normalized.toAgentId
    ) {
      replaced = true;
      return normalized;
    }
    return existing;
  });
  if (!replaced) {
    next.push(normalized);
  }
  return next;
}

/**
 * Returns the top positive-trust allies for `agentId`, ordered highest score first
 * (tie-breaking deterministically by `toAgentId`).
 */
export function getTopAllies(
  edges: TrustMatrix,
  agentId: string,
  limit: number,
): TrustEdge[] {
  if (limit <= 0) {
    return [];
  }
  return edges
    .filter(
      (e) =>
        e.fromAgentId === agentId &&
        e.toAgentId !== agentId &&
        e.score > 0,
    )
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.toAgentId.localeCompare(b.toAgentId);
    })
    .slice(0, limit);
}

/**
 * Returns the top negative-trust threats for `agentId`, ordered lowest score first
 * (tie-breaking deterministically by `toAgentId`).
 */
export function getTopThreats(
  edges: TrustMatrix,
  agentId: string,
  limit: number,
): TrustEdge[] {
  if (limit <= 0) {
    return [];
  }
  return edges
    .filter(
      (e) =>
        e.fromAgentId === agentId &&
        e.toAgentId !== agentId &&
        e.score < 0,
    )
    .sort((a, b) => {
      if (a.score !== b.score) {
        return a.score - b.score;
      }
      return a.toAgentId.localeCompare(b.toAgentId);
    })
    .slice(0, limit);
}
