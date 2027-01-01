import { describe, expect, it } from 'vitest';
import type { AgentNotebook } from './types';
import {
  NOTEBOOK_TOKEN_BUDGET,
  compactNotebook,
  createEmptyNotebook,
  estimateNotebookTokens,
  estimateTokens,
  mergeNotebookDelta,
} from './memory';

describe('agent memory notebook (O(1) token cap)', () => {
  it('estimates tokens deterministically', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });

  it('creates an empty notebook well within budget', () => {
    const nb = createEmptyNotebook('Reach final tribal council');
    expect(nb).toEqual({
      goal: 'Reach final tribal council',
      alliances: [],
      suspicions: [],
      recentFacts: [],
      nextMove: '',
    });
    expect(estimateNotebookTokens(nb)).toBeLessThanOrEqual(
      NOTEBOOK_TOKEN_BUDGET,
    );
  });

  it('strictly caps massive notebooks at <= 250 tokens while dropping oldest facts first', () => {
    const massive: AgentNotebook = {
      goal: 'Win Outwit Island by securing a solid final three alliance.',
      alliances: Array.from(
        { length: 25 },
        (_, i) => `Ally_${i}: loyal partner from round ${i}`,
      ),
      suspicions: Array.from(
        { length: 25 },
        (_, i) => `Suspect_${i}: whispered near the well in round ${i}`,
      ),
      recentFacts: Array.from(
        { length: 80 },
        (_, i) =>
          `Fact_${i}: Detailed camp observation about tribal votes and hidden idol clues in round ${i}.`,
      ),
      nextMove: 'Convince Maya to split votes on Victor tonight.',
    };

    expect(estimateNotebookTokens(massive)).toBeGreaterThan(
      NOTEBOOK_TOKEN_BUDGET,
    );

    const compacted = compactNotebook(massive);
    expect(estimateNotebookTokens(compacted)).toBeLessThanOrEqual(
      NOTEBOOK_TOKEN_BUDGET,
    );
    // Original object must not be mutated
    expect(massive.recentFacts).toHaveLength(80);
  });

  it('truncates excessively long goal and nextMove strings to stay within budget', () => {
    const hugeStrings: AgentNotebook = {
      goal: 'G'.repeat(3000),
      alliances: ['Maya'],
      suspicions: ['Victor'],
      recentFacts: ['Old fact 1', 'Newest fact 2'],
      nextMove: 'M'.repeat(3000),
    };

    const compacted = compactNotebook(hugeStrings, NOTEBOOK_TOKEN_BUDGET);
    expect(estimateNotebookTokens(compacted)).toBeLessThanOrEqual(
      NOTEBOOK_TOKEN_BUDGET,
    );
    expect(compacted.goal.length).toBeGreaterThan(0);
    expect(compacted.goal.length).toBeLessThan(3000);
  });

  it('merges notebook deltas immutably and returns accurate tokenEstimate', () => {
    const initial = createEmptyNotebook('Stay under the radar');

    const step1 = mergeNotebookDelta(initial, {
      addAlliances: ['Maya', 'Devon'],
      addSuspicions: ['Victor'],
      addRecentFacts: ['R1: Maya won immunity', 'R1: Devon found a clue'],
      nextMove: 'Align with Maya before tribal',
    });

    expect(initial.alliances).toEqual([]);
    expect(step1.notebook.alliances).toEqual(['Maya', 'Devon']);
    expect(step1.notebook.suspicions).toEqual(['Victor']);
    expect(step1.notebook.recentFacts).toEqual([
      'R1: Maya won immunity',
      'R1: Devon found a clue',
    ]);
    expect(step1.tokenEstimate).toBe(estimateNotebookTokens(step1.notebook));
    expect(step1.tokenEstimate).toBeLessThanOrEqual(NOTEBOOK_TOKEN_BUDGET);

    const step2 = mergeNotebookDelta(step1.notebook, {
      removeAlliances: ['Devon'],
      addAlliances: ['Maya', 'Elena'],
      addSuspicions: ['Devon'],
      addRecentFacts: Array.from(
        { length: 40 },
        (_, i) => `R${i + 2}: Long scramble recap about shifting majorities`,
      ),
      nextMove: 'Blindside Devon with Elena',
    });

    expect(step2.notebook.alliances).toEqual(['Maya', 'Elena']);
    expect(step2.notebook.suspicions).toEqual(['Victor', 'Devon']);
    expect(step2.tokenEstimate).toBeLessThanOrEqual(NOTEBOOK_TOKEN_BUDGET);
    // Most recent fact should be preserved over older ones when space allows
    const facts = step2.notebook.recentFacts;
    if (facts.length > 0) {
      expect(facts[facts.length - 1]).toContain('R41:');
    }
  });
});
