'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_PROVIDER_ORDER,
  TASK_TIERS,
  type CircuitState,
  type ProviderCircuitStatus,
  type ProviderId,
  type TaskTier,
} from '@/llm/types';
import type {
  RouterStatusDto,
  UsageBreakdownDto,
  UsageSummaryDto,
} from '@/server/season-service';
import { formatUsd } from './CostBadge';

export interface RouterStatusDialogProps {
  open: boolean;
  onClose: () => void;
  seasonId: string;
  spentUsd: number;
  budgetUsd: number;
  routerStatus: RouterStatusDto;
  usageSummary: UsageSummaryDto;
  onBudgetUpdated?: (nextBudgetUsd: number) => void;
}

const PROVIDER_META: Record<
  ProviderId,
  { title: string; detail: string }
> = {
  gemini_paid: {
    title: 'Gemini Paid',
    detail: 'helium / 3.5-flash-lite / decision-2',
  },
  gemini_free: {
    title: 'Gemini Free',
    detail: 'Free quota tier',
  },
  openrouter_free: {
    title: 'OpenRouter :free',
    detail: 'Zero-cost fallback models',
  },
  groq_free: {
    title: 'Groq Free',
    detail: 'Fast free inference tier',
  },
  mock: {
    title: 'MockBrain',
    detail: 'Local deterministic PRNG fallback',
  },
};

function formatCircuitState(state: CircuitState): string {
  if (state === 'half_open') return 'half-open';
  return state;
}

function formatPreciseUsd(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? amount : 0;
  if (safe === 0) return '$0.00';
  if (safe < 0.01) return `$${safe.toFixed(4)}`;
  return `$${safe.toFixed(2)}`;
}

/**
 * Native HTML `<dialog>` modal displaying live LLM Router spend vs. budget cap,
 * interactive `PATCH /api/seasons/:id` budget update controls, provider cascade
 * circuit-breaker health, and token/cost breakdowns by provider and tier.
 */
export function RouterStatusDialog({
  open,
  onClose,
  seasonId,
  spentUsd,
  budgetUsd,
  routerStatus,
  usageSummary,
  onBudgetUpdated,
}: RouterStatusDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const budgetInputId = useId();

  const budgetSyncKey = `${open ? '1' : '0'}:${seasonId}:${budgetUsd}`;
  const [budgetEdit, setBudgetEdit] = useState<{ key: string; value: string }>({
    key: '',
    value: '',
  });
  const [savedOverride, setSavedOverride] = useState<{
    key: string;
    budget: number;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveConfirmation, setSaveConfirmation] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const effectiveBudget =
    savedOverride?.key === budgetSyncKey ? savedOverride.budget : budgetUsd;

  const budgetInputValue =
    budgetEdit.key === budgetSyncKey
      ? budgetEdit.value
      : effectiveBudget.toFixed(2);

  const sliderNumericValue = useMemo(() => {
    const parsed = Number(budgetInputValue);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0.4;
    return Math.min(5, Math.max(0.05, parsed));
  }, [budgetInputValue]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [open]);

  // Progressive-enhancement fallback for light-dismiss when native closedBy is unavailable (e.g. Safari, jsdom).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (
      typeof HTMLDialogElement !== 'undefined' &&
      'closedBy' in HTMLDialogElement.prototype
    ) {
      return;
    }

    let pressedOutside = false;
    const isOutside = (clientX: number, clientY: number) => {
      const rect = dialog.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        return true;
      }
      return (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside =
        event.target === dialog && isOutside(event.clientX, event.clientY);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (
        pressedOutside &&
        event.target === dialog &&
        isOutside(event.clientX, event.clientY) &&
        dialog.open
      ) {
        dialog.close();
      }
      pressedOutside = false;
    };
    const handleClick = (event: MouseEvent) => {
      if (
        event.target === dialog &&
        isOutside(event.clientX, event.clientY) &&
        dialog.open
      ) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    dialog.addEventListener('click', handleClick);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
      dialog.removeEventListener('click', handleClick);
    };
  }, []);

  const requestClose = () => {
    setErrorMessage(null);
    setSaveConfirmation(null);
    const dialog = dialogRef.current;
    if (dialog && dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    } else {
      onClose();
    }
  };

  const handleNativeClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    setErrorMessage(null);
    setSaveConfirmation(null);
    if (open) {
      onClose();
    }
  };

  const orderedProviders: ProviderCircuitStatus[] = useMemo(() => {
    const byId = new Map<ProviderId, ProviderCircuitStatus>();
    for (const p of routerStatus.providers ?? []) {
      byId.set(p.provider, p);
    }

    return DEFAULT_PROVIDER_ORDER.map((id) => {
      const existing = byId.get(id);
      if (existing) return existing;
      return {
        provider: id,
        state: 'closed' as const,
        consecutiveFailures: 0,
        openedAt: null,
        cooldownUntil: null,
        available: id === 'mock',
        availableByTier: {
          decision: id === 'mock',
          scramble: id === 'mock',
          narrative: id === 'mock',
        },
      };
    });
  }, [routerStatus.providers]);

  const safeSpent = Number.isFinite(spentUsd) && spentUsd > 0 ? spentUsd : 0;
  const safeBudget =
    Number.isFinite(effectiveBudget) && effectiveBudget > 0
      ? effectiveBudget
      : 0;
  const budgetExhausted = safeBudget > 0 && safeSpent >= safeBudget;
  const spendRatio = safeBudget > 0 ? safeSpent / safeBudget : 0;
  const spendPct = Math.min(100, Math.max(0, Math.round(spendRatio * 100)));

  const activeProviderId: ProviderId = useMemo(() => {
    if (budgetExhausted) return 'mock';
    const candidate = orderedProviders.find(
      (p) => p.available && p.state !== 'open',
    );
    return candidate?.provider ?? 'mock';
  }, [orderedProviders, budgetExhausted]);

  const hasOpenOrHalfOpenCircuit = orderedProviders.some(
    (p) => p.state !== 'closed',
  );
  const fallbackActive =
    activeProviderId !== 'gemini_paid' ||
    budgetExhausted ||
    hasOpenOrHalfOpenCircuit ||
    (usageSummary.fallbackCalls ?? 0) > 0;

  const handleBudgetSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    if (isSaving) return;

    setErrorMessage(null);
    setSaveConfirmation(null);

    const parsed = Number(budgetInputValue);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) {
      setErrorMessage('Budget cap must be between $0.01 and $100.00.');
      return;
    }

    const rounded = Math.round(parsed * 100) / 100;
    setIsSaving(true);
    try {
      const response = await fetch(
        `/api/seasons/${encodeURIComponent(seasonId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ budgetUsd: rounded }),
        },
      );

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string } | string;
          message?: string;
        } | null;
        const msg =
          typeof body?.error === 'string'
            ? body.error
            : body?.error?.message ??
              body?.message ??
              `Failed to update budget cap (${response.status}).`;
        setErrorMessage(msg);
        return;
      }

      const data = (await response.json().catch(() => null)) as {
        season?: { budgetUsd?: number };
      } | null;
      const confirmedBudget =
        typeof data?.season?.budgetUsd === 'number'
          ? data.season.budgetUsd
          : rounded;

      setSavedOverride({ key: budgetSyncKey, budget: confirmedBudget });
      setBudgetEdit({
        key: budgetSyncKey,
        value: confirmedBudget.toFixed(2),
      });
      setSaveConfirmation(
        `Budget cap updated to ${formatUsd(confirmedBudget)}.`,
      );
      onBudgetUpdated?.(confirmedBudget);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Network error while updating budget cap.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const providerBreakdownEntries: Array<{
    providerId: string;
    label: string;
    stats: UsageBreakdownDto;
  }> = useMemo(() => {
    const raw = usageSummary.byProvider ?? {};
    const entries: Array<{
      providerId: string;
      label: string;
      stats: UsageBreakdownDto;
    }> = [];
    const seen = new Set<string>();

    for (const id of DEFAULT_PROVIDER_ORDER) {
      if (raw[id]) {
        seen.add(id);
        entries.push({
          providerId: id,
          label: PROVIDER_META[id].title,
          stats: raw[id]!,
        });
      }
    }
    for (const [id, stats] of Object.entries(raw)) {
      if (!seen.has(id)) {
        entries.push({ providerId: id, label: id, stats });
      }
    }
    return entries;
  }, [usageSummary.byProvider]);

  const tierBreakdownEntries: Array<{
    tier: TaskTier;
    stats: UsageBreakdownDto;
  }> = useMemo(() => {
    const raw = usageSummary.byTier;
    if (!raw) return [];
    return TASK_TIERS.map((tier) => ({
      tier,
      stats: raw[tier] ?? {
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
      },
    }));
  }, [usageSummary.byTier]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleNativeClose}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="stage-dialog glass-panel m-auto max-h-[90dvh] w-[min(94vw,42rem)] overflow-y-auto rounded-2xl p-0 text-[var(--text-primary)] open:block"
    >
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber)]">
                Multi-Provider Cascade
              </p>
              {fallbackActive ? (
                <span
                  data-testid="fallback-active-badge"
                  className="rounded-full border border-[var(--accent-ember)]/70 bg-[rgba(201,95,43,0.24)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#ffd4be]"
                >
                  Fallback Active
                </span>
              ) : (
                <span className="rounded-full border border-[#8fc294]/45 bg-[rgba(104,166,114,0.2)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#dff7e2]">
                  Primary Active
                </span>
              )}
            </div>
            <h1
              id={titleId}
              className="mt-1 text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl"
            >
              LLM Router & Spend Status
            </h1>
          </div>

          <button
            type="button"
            onClick={requestClose}
            aria-label="Close router status dialog"
            className="min-h-[32px] rounded-xl border border-[var(--border-subtle)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            Close
          </button>
        </div>

        {/* Spend Progress Meter & Interactive Budget Cap Form */}
        <form
          noValidate
          onSubmit={handleBudgetSubmit}
          className="flex flex-col gap-3.5 rounded-2xl border border-[var(--border-subtle)] bg-[rgba(12,17,22,0.82)] p-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                Season Spend vs. Cap
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[var(--text-primary)]">
                {formatPreciseUsd(safeSpent)}{' '}
                <span className="text-sm font-normal text-[var(--text-secondary)]">
                  / {formatUsd(safeBudget)}
                </span>
              </p>
            </div>

            <div className="text-right font-mono text-xs tabular-nums text-[var(--text-secondary)]">
              <span>Global Spend: {formatPreciseUsd(usageSummary.globalSpendUsd)}</span>
            </div>
          </div>

          <div
            role="progressbar"
            aria-label="Season LLM budget usage"
            aria-valuenow={Math.round(safeSpent * 1000) / 1000}
            aria-valuemin={0}
            aria-valuemax={safeBudget}
            className="h-2 w-full overflow-hidden rounded-full bg-white/10"
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${spendPct}%`,
                backgroundColor:
                  spendRatio >= 0.8
                    ? 'var(--accent-ember)'
                    : 'var(--accent-amber)',
              }}
            />
          </div>

          {errorMessage ? (
            <div
              role="alert"
              className="rounded-xl border border-[var(--accent-ember)]/70 bg-[rgba(120,38,18,0.38)] px-3.5 py-2.5 text-xs text-[#ffd7be]"
            >
              {errorMessage}
            </div>
          ) : null}

          {saveConfirmation ? (
            <div
              role="status"
              className="rounded-xl border border-[#8fc294]/50 bg-[rgba(54,96,62,0.32)] px-3.5 py-2.5 text-xs text-[#dff7e2]"
            >
              {saveConfirmation}
            </div>
          ) : null}

          <div className="flex flex-col gap-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor={budgetInputId}
                className="text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Budget Cap (USD)
              </label>
              <span className="font-mono text-xs text-[var(--text-secondary)]">
                Auto-falls back to MockBrain when cap is reached
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="range"
                aria-label="Budget cap slider"
                min={0.05}
                max={5}
                step={0.05}
                value={sliderNumericValue}
                onChange={(event) => {
                  setSaveConfirmation(null);
                  setErrorMessage(null);
                  setBudgetEdit({
                    key: budgetSyncKey,
                    value: Number(event.target.value).toFixed(2),
                  });
                }}
                className="min-w-[9rem] flex-1 accent-[var(--accent-amber)]"
              />

              <input
                id={budgetInputId}
                name="budgetUsd"
                type="number"
                min={0.01}
                max={100}
                step={0.01}
                value={budgetInputValue}
                onChange={(event) => {
                  setSaveConfirmation(null);
                  setErrorMessage(null);
                  setBudgetEdit({
                    key: budgetSyncKey,
                    value: event.target.value,
                  });
                }}
                className="w-24 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-bg-deep)] px-3 py-1.5 font-mono text-xs tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-amber)] focus:outline-none"
              />

              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[34px] rounded-xl bg-[var(--accent-amber)] px-4 py-1.5 text-xs font-semibold text-[#14110b] transition-colors hover:bg-[var(--accent-amber-bright)] disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
              >
                {isSaving ? 'Saving…' : 'Save Budget'}
              </button>
            </div>
          </div>
        </form>

        {/* Provider Cascade & Circuit Breaker Health */}
        <section aria-label="Provider cascade status" className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-[0.15em] text-[var(--accent-amber)]">
              Provider Cascade & Circuit Breakers
            </h2>
            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
              Active: {PROVIDER_META[activeProviderId].title}
            </span>
          </div>

          <ol className="space-y-2">
            {orderedProviders.map((prov, idx) => {
              const meta = PROVIDER_META[prov.provider];
              const isActiveHop = prov.provider === activeProviderId;
              const formattedState = formatCircuitState(prov.state);

              return (
                <li
                  key={prov.provider}
                  data-testid={`provider-row-${prov.provider}`}
                  className={[
                    'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs',
                    isActiveHop
                      ? 'border-[var(--accent-amber)]/65 bg-[rgba(229,154,56,0.12)]'
                      : 'border-[var(--border-subtle)] bg-[rgba(12,17,22,0.68)]',
                  ].join(' ')}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                        #{idx + 1}
                      </span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        {meta.title}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                        ({prov.provider})
                      </span>
                      {isActiveHop ? (
                        <span className="rounded-full bg-[var(--accent-amber)] px-2 py-0.5 font-mono text-[9px] font-bold uppercase text-[#14110b]">
                          Active
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      {meta.detail}
                      {!prov.available ? ' • Key not configured' : ''}
                      {prov.lastError ? ` • Last error: ${prov.lastError}` : ''}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                    <span className="tabular-nums text-[var(--text-secondary)]">
                      Failures: {prov.consecutiveFailures}
                    </span>
                    <span
                      className={[
                        'rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase',
                        prov.state === 'open'
                          ? 'border-[var(--accent-ember)]/75 bg-[rgba(190,62,34,0.3)] text-[#ffd4c4]'
                          : prov.state === 'half_open'
                            ? 'border-[var(--accent-amber)]/70 bg-[rgba(229,154,56,0.22)] text-[#ffe3b0]'
                            : 'border-[#8fc294]/45 bg-[rgba(104,166,114,0.18)] text-[#dff7e2]',
                      ].join(' ')}
                    >
                      {formattedState}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Token & Cost Breakdown from usageSummary */}
        <section aria-label="Token and cost usage summary" className="flex flex-col gap-3">
          <h2 className="text-xs font-semibold uppercase tracking-[0.15em] text-[var(--accent-amber)]">
            Token & Cost Breakdown
          </h2>

          {/* Totals */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] p-2.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                LLM Calls
              </p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                {usageSummary.calls}
                {(usageSummary.fallbackCalls ?? 0) > 0
                  ? ` (${usageSummary.fallbackCalls} fb)`
                  : ''}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] p-2.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                Input Tokens
              </p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                {usageSummary.inputTokens.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] p-2.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                Output Tokens
              </p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                {usageSummary.outputTokens.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] p-2.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                Metered Cost
              </p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--accent-amber-bright)]">
                {formatPreciseUsd(usageSummary.costUsd)}
              </p>
            </div>
          </div>

          {/* Breakdown Tables: By Task Tier & By Provider */}
          {tierBreakdownEntries.length > 0 ||
          providerBreakdownEntries.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {tierBreakdownEntries.length > 0 ? (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[rgba(12,17,22,0.72)] p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    By Task Tier
                  </p>
                  <table className="mt-2 w-full text-left font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[10px] text-[var(--text-secondary)]">
                        <th scope="col" className="pb-1.5 font-medium">
                          Tier
                        </th>
                        <th scope="col" className="pb-1.5 text-right font-medium">
                          Calls
                        </th>
                        <th scope="col" className="pb-1.5 text-right font-medium">
                          Tokens
                        </th>
                        <th scope="col" className="pb-1.5 text-right font-medium">
                          USD
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {tierBreakdownEntries.map(({ tier, stats }) => (
                        <tr
                          key={tier}
                          className="border-b border-[var(--border-subtle)]/40 last:border-none"
                        >
                          <th
                            scope="row"
                            className="py-1.5 font-medium capitalize text-[var(--text-primary)]"
                          >
                            {tier}
                          </th>
                          <td className="py-1.5 text-right tabular-nums text-[var(--text-secondary)]">
                            {stats.calls}
                          </td>
                          <td className="py-1.5 text-right tabular-nums text-[var(--text-secondary)]">
                            {(
                              stats.inputTokens + stats.outputTokens
                            ).toLocaleString()}
                          </td>
                          <td className="py-1.5 text-right tabular-nums text-[var(--accent-amber-bright)]">
                            {formatPreciseUsd(stats.costUsd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {providerBreakdownEntries.length > 0 ? (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[rgba(12,17,22,0.72)] p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    By Provider
                  </p>
                  <table className="mt-2 w-full text-left font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[10px] text-[var(--text-secondary)]">
                        <th scope="col" className="pb-1.5 font-medium">
                          Provider
                        </th>
                        <th scope="col" className="pb-1.5 text-right font-medium">
                          Calls
                        </th>
                        <th scope="col" className="pb-1.5 text-right font-medium">
                          Tokens
                        </th>
                        <th scope="col" className="pb-1.5 text-right font-medium">
                          USD
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {providerBreakdownEntries.map(
                        ({ providerId, label, stats }) => (
                          <tr
                            key={providerId}
                            className="border-b border-[var(--border-subtle)]/40 last:border-none"
                          >
                            <th
                              scope="row"
                              className="py-1.5 font-medium text-[var(--text-primary)]"
                            >
                              {label}
                            </th>
                            <td className="py-1.5 text-right tabular-nums text-[var(--text-secondary)]">
                              {stats.calls}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-[var(--text-secondary)]">
                              {(
                                stats.inputTokens + stats.outputTokens
                              ).toLocaleString()}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-[var(--accent-amber-bright)]">
                              {formatPreciseUsd(stats.costUsd)}
                            </td>
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
    </dialog>
  );
}
