export interface SeededPrng {
  /** Returns a deterministic float in [0, 1). */
  next(): number;
  /** Returns a deterministic integer in [min, max] (inclusive). */
  int(min: number, max: number): number;
  /** Picks a deterministic element from a non-empty array without mutating it. */
  pick<T>(arr: readonly T[]): T;
  /** Returns a deterministically shuffled copy of the array without mutating it. */
  shuffle<T>(arr: readonly T[]): T[];
}

/**
 * Creates a seeded deterministic pseudo-random number generator using mulberry32.
 */
export function createPrng(seed: number): SeededPrng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    if (!Number.isInteger(min) || !Number.isInteger(max)) {
      throw new RangeError('min and max must be integers');
    }
    if (min > max) {
      throw new RangeError(`min (${min}) must be <= max (${max})`);
    }
    return min + Math.floor(next() * (max - min + 1));
  };

  const pick = <T>(arr: readonly T[]): T => {
    if (arr.length === 0) {
      throw new RangeError('Cannot pick from an empty array');
    }
    return arr[int(0, arr.length - 1)]!;
  };

  const shuffle = <T>(arr: readonly T[]): T[] => {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      const tmp = copy[i]!;
      copy[i] = copy[j]!;
      copy[j] = tmp;
    }
    return copy;
  };

  return { next, int, pick, shuffle };
}
