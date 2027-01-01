import type { AgentNotebook, AgentNotebookDelta } from './types';

export const NOTEBOOK_TOKEN_BUDGET = 250;

/**
 * Deterministic lightweight token estimator (~4 chars per token).
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return Math.ceil(text.length / 4);
}

/**
 * Serializes a notebook to compact JSON for deterministic token budgeting.
 */
export function serializeNotebook(notebook: AgentNotebook): string {
  return JSON.stringify(notebook);
}

/**
 * Estimates the serialized token count of an agent notebook.
 */
export function estimateNotebookTokens(notebook: AgentNotebook): number {
  return estimateTokens(serializeNotebook(notebook));
}

/**
 * Creates a clean empty notebook with an optional initial goal.
 */
export function createEmptyNotebook(goal = ''): AgentNotebook {
  return {
    goal: goal.trim(),
    alliances: [],
    suspicions: [],
    recentFacts: [],
    nextMove: '',
  };
}

function cleanStringList(items: readonly string[]): string[] {
  const result: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      result.push(trimmed);
    }
  }
  return result;
}

function truncateStringToFit(
  value: string,
  fits: (candidate: string) => boolean,
): string {
  if (fits(value)) {
    return value;
  }
  if (value.length === 0) {
    return '';
  }

  let low = 0;
  let high = value.length;
  let best = '';

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate =
      mid === 0
        ? ''
        : mid < value.length
          ? `${value.slice(0, Math.max(0, mid - 1)).trimEnd()}…`
          : value;
    if (fits(candidate)) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return best;
}

/**
 * Compacts an agent notebook so its serialized token count never exceeds `maxTokens`.
 * Trims oldest `recentFacts`, then `suspicions`, then `alliances`, and finally truncates
 * `nextMove` and `goal` if necessary — guaranteeing O(1) prompt size across any season length.
 */
export function compactNotebook(
  notebook: AgentNotebook,
  maxTokens: number = NOTEBOOK_TOKEN_BUDGET,
): AgentNotebook {
  const compacted: AgentNotebook = {
    goal: notebook.goal.trim(),
    alliances: cleanStringList(notebook.alliances),
    suspicions: cleanStringList(notebook.suspicions),
    recentFacts: cleanStringList(notebook.recentFacts),
    nextMove: notebook.nextMove.trim(),
  };

  if (maxTokens <= 0) {
    return createEmptyNotebook('');
  }

  if (estimateNotebookTokens(compacted) <= maxTokens) {
    return compacted;
  }

  // 1. Trim oldest recentFacts first
  while (
    compacted.recentFacts.length > 0 &&
    estimateNotebookTokens(compacted) > maxTokens
  ) {
    compacted.recentFacts.shift();
  }

  // 2. Trim oldest suspicions next
  while (
    compacted.suspicions.length > 0 &&
    estimateNotebookTokens(compacted) > maxTokens
  ) {
    compacted.suspicions.shift();
  }

  // 3. Trim oldest alliances next
  while (
    compacted.alliances.length > 0 &&
    estimateNotebookTokens(compacted) > maxTokens
  ) {
    compacted.alliances.shift();
  }

  // 4. Truncate nextMove if still over budget
  if (estimateNotebookTokens(compacted) > maxTokens) {
    compacted.nextMove = truncateStringToFit(compacted.nextMove, (candidate) => {
      return (
        estimateNotebookTokens({ ...compacted, nextMove: candidate }) <=
        maxTokens
      );
    });
  }

  // 5. Truncate goal as last resort
  if (estimateNotebookTokens(compacted) > maxTokens) {
    compacted.goal = truncateStringToFit(compacted.goal, (candidate) => {
      return (
        estimateNotebookTokens({ ...compacted, goal: candidate }) <= maxTokens
      );
    });
  }

  return compacted;
}

function mergeListWithAddRemove(
  current: readonly string[],
  replacement?: readonly string[],
  additions?: readonly string[],
  removals?: readonly string[],
): string[] {
  let next =
    replacement !== undefined
      ? cleanStringList(replacement)
      : cleanStringList(current);

  if (removals && removals.length > 0) {
    const removeSet = new Set(cleanStringList(removals));
    next = next.filter((item) => !removeSet.has(item));
  }

  if (additions && additions.length > 0) {
    const existing = new Set(next);
    for (const item of cleanStringList(additions)) {
      if (!existing.has(item)) {
        existing.add(item);
        next.push(item);
      }
    }
  }

  return next;
}

export interface NotebookMergeResult {
  notebook: AgentNotebook;
  tokenEstimate: number;
}

/**
 * Pure immutable update that merges a delta into `current` and compacts the result
 * to fit within `maxTokens`.
 */
export function mergeNotebookDelta(
  current: AgentNotebook,
  delta: AgentNotebookDelta,
  maxTokens: number = NOTEBOOK_TOKEN_BUDGET,
): NotebookMergeResult {
  const merged: AgentNotebook = {
    goal: delta.goal !== undefined ? delta.goal : current.goal,
    alliances: mergeListWithAddRemove(
      current.alliances,
      delta.alliances,
      delta.addAlliances,
      delta.removeAlliances,
    ),
    suspicions: mergeListWithAddRemove(
      current.suspicions,
      delta.suspicions,
      delta.addSuspicions,
      delta.removeSuspicions,
    ),
    recentFacts:
      delta.recentFacts !== undefined
        ? [
            ...cleanStringList(delta.recentFacts),
            ...cleanStringList(delta.addRecentFacts ?? []),
          ]
        : [
            ...cleanStringList(current.recentFacts),
            ...cleanStringList(delta.addRecentFacts ?? []),
          ],
    nextMove: delta.nextMove !== undefined ? delta.nextMove : current.nextMove,
  };

  const notebook = compactNotebook(merged, maxTokens);
  return {
    notebook,
    tokenEstimate: estimateNotebookTokens(notebook),
  };
}
