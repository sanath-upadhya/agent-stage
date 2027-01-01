import { describe, expect, it } from 'vitest';
import type { TrustEdge } from './types';
import {
  TRUST_MAX,
  TRUST_MIN,
  applyTrustDelta,
  clampTrust,
  getTopAllies,
  getTopThreats,
  getTrustScore,
  upsertTrustEdge,
} from './trust';

describe('trust matrix helpers', () => {
  it('clamps scores strictly within [-100, +100] as integers', () => {
    expect(clampTrust(0)).toBe(0);
    expect(clampTrust(-0)).toBe(0);
    expect(clampTrust(150)).toBe(TRUST_MAX);
    expect(clampTrust(-250)).toBe(TRUST_MIN);
    expect(clampTrust(42.6)).toBe(43);
    expect(clampTrust(-42.6)).toBe(-43);
    expect(() => clampTrust(Number.NaN)).toThrow(RangeError);
    expect(() => clampTrust(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('supports asymmetric directed edges and default score lookup', () => {
    const edges: TrustEdge[] = [
      { fromAgentId: 'a1', toAgentId: 'a2', score: 60, updatedRound: 1 },
      { fromAgentId: 'a2', toAgentId: 'a1', score: -45, updatedRound: 1 },
    ];

    expect(getTrustScore(edges, 'a1', 'a2')).toBe(60);
    expect(getTrustScore(edges, 'a2', 'a1')).toBe(-45);
    expect(getTrustScore(edges, 'a1', 'a3')).toBe(0);
    expect(getTrustScore(edges, 'a1', 'a3', 10)).toBe(10);
    expect(getTrustScore(edges, 'a1', 'a1', 5)).toBe(5);
  });

  it('applies trust deltas purely, clamps bounds, and ignores self-edges', () => {
    const edges: TrustEdge[] = [
      { fromAgentId: 'a1', toAgentId: 'a2', score: 85, updatedRound: 1 },
    ];

    expect(applyTrustDelta(edges, 'a1', 'a1', 25, 2)).toBeNull();

    const boosted = applyTrustDelta(edges, 'a1', 'a2', 40, 2);
    expect(boosted).toEqual({
      fromAgentId: 'a1',
      toAgentId: 'a2',
      score: 100,
      updatedRound: 2,
    });
    // Original edges array is never mutated
    expect(edges[0]?.score).toBe(85);

    const betrayal = applyTrustDelta(edges, 'a1', 'a3', -150, 3);
    expect(betrayal).toEqual({
      fromAgentId: 'a1',
      toAgentId: 'a3',
      score: -100,
      updatedRound: 3,
    });

    const updatedMatrix = upsertTrustEdge(edges, boosted!);
    expect(getTrustScore(updatedMatrix, 'a1', 'a2')).toBe(100);
    expect(
      upsertTrustEdge(updatedMatrix, {
        fromAgentId: 'a1',
        toAgentId: 'a1',
        score: 99,
        updatedRound: 3,
      }),
    ).toEqual(updatedMatrix);
  });

  it('returns top allies and threats in deterministic order', () => {
    const edges: TrustEdge[] = [
      { fromAgentId: 'a1', toAgentId: 'a2', score: 40, updatedRound: 2 },
      { fromAgentId: 'a1', toAgentId: 'a3', score: 75, updatedRound: 2 },
      { fromAgentId: 'a1', toAgentId: 'a4', score: 40, updatedRound: 2 },
      { fromAgentId: 'a1', toAgentId: 'a5', score: 0, updatedRound: 2 },
      { fromAgentId: 'a1', toAgentId: 'a6', score: -25, updatedRound: 2 },
      { fromAgentId: 'a1', toAgentId: 'a7', score: -80, updatedRound: 2 },
      { fromAgentId: 'a1', toAgentId: 'a8', score: -25, updatedRound: 2 },
      { fromAgentId: 'a2', toAgentId: 'a1', score: 95, updatedRound: 2 },
    ];

    expect(getTopAllies(edges, 'a1', 2).map((e) => e.toAgentId)).toEqual([
      'a3',
      'a2',
    ]);
    expect(getTopAllies(edges, 'a1', 5).map((e) => e.toAgentId)).toEqual([
      'a3',
      'a2',
      'a4',
    ]);
    expect(getTopAllies(edges, 'a1', 0)).toEqual([]);

    expect(getTopThreats(edges, 'a1', 2).map((e) => e.toAgentId)).toEqual([
      'a7',
      'a6',
    ]);
    expect(getTopThreats(edges, 'a1', 5).map((e) => e.toAgentId)).toEqual([
      'a7',
      'a6',
      'a8',
    ]);
    expect(getTopThreats(edges, 'a1', 0)).toEqual([]);
  });
});
