import { describe, expect, it } from 'vitest';
import { createPrng } from './prng';

describe('createPrng (mulberry32)', () => {
  it('produces identical sequences for identical seeds', () => {
    const a = createPrng(42);
    const b = createPrng(42);

    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());

    expect(seqA).toEqual(seqB);
    for (const value of seqA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('produces different sequences for different seeds', () => {
    const a = createPrng(1);
    const b = createPrng(2);

    const seqA = Array.from({ length: 10 }, () => a.next());
    const seqB = Array.from({ length: 10 }, () => b.next());

    expect(seqA).not.toEqual(seqB);
  });

  it('generates inclusive integers within [min, max]', () => {
    const prng = createPrng(999);
    const seen = new Set<number>();

    for (let i = 0; i < 200; i += 1) {
      const n = prng.int(-2, 3);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(-2);
      expect(n).toBeLessThanOrEqual(3);
      seen.add(n);
    }

    expect(seen).toEqual(new Set([-2, -1, 0, 1, 2, 3]));
    expect(prng.int(7, 7)).toBe(7);
  });

  it('throws on invalid int bounds', () => {
    const prng = createPrng(7);
    expect(() => prng.int(5, 2)).toThrow(RangeError);
    expect(() => prng.int(1.5, 5)).toThrow(RangeError);
    expect(() => prng.int(1, 5.5)).toThrow(RangeError);
  });

  it('picks deterministically without mutating the input array', () => {
    const items = ['alpha', 'beta', 'gamma', 'delta'];
    const snapshot = [...items];

    const a = createPrng(1234);
    const b = createPrng(1234);

    const picksA = Array.from({ length: 15 }, () => a.pick(items));
    const picksB = Array.from({ length: 15 }, () => b.pick(items));

    expect(picksA).toEqual(picksB);
    expect(items).toEqual(snapshot);
    for (const item of picksA) {
      expect(items).toContain(item);
    }
    expect(() => a.pick([])).toThrow(RangeError);
  });

  it('shuffles deterministically without mutating the input array', () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const snapshot = [...items];

    const a = createPrng(2027);
    const b = createPrng(2027);

    const shuffledA = a.shuffle(items);
    const shuffledB = b.shuffle(items);

    expect(shuffledA).toEqual(shuffledB);
    expect(shuffledA).not.toBe(items);
    expect(items).toEqual(snapshot);
    expect([...shuffledA].sort((x, y) => x - y)).toEqual(items);
  });
});
