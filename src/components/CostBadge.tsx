'use client';

export interface CostBadgeProps {
  spentUsd: number;
  budgetUsd: number;
  providerLabel?: string;
  onClick?: () => void;
  className?: string;
  compact?: boolean;
  ariaLabel?: string;
}

const NEAR_CAP_RATIO = 0.8;

export function formatUsd(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? amount : 0;
  return `$${safe.toFixed(2)}`;
}

export function CostBadge({
  spentUsd,
  budgetUsd,
  providerLabel,
  onClick,
  className = '',
  compact = false,
  ariaLabel,
}: CostBadgeProps) {
  const safeSpent = Number.isFinite(spentUsd) && spentUsd > 0 ? spentUsd : 0;
  const safeBudget = Number.isFinite(budgetUsd) && budgetUsd > 0 ? budgetUsd : 0;
  const rawRatio = safeBudget > 0 ? safeSpent / safeBudget : 0;
  const pct = Math.min(100, Math.max(0, Math.round(rawRatio * 100)));
  const isNearCap = safeBudget > 0 && rawRatio >= NEAR_CAP_RATIO;

  const formattedSpend = `${formatUsd(safeSpent)} / ${formatUsd(safeBudget)}`;
  const computedAriaLabel =
    ariaLabel ??
    `Spend ${formattedSpend}${providerLabel ? ` on ${providerLabel}` : ''}${isNearCap ? ' (near budget cap)' : ''}`;

  const baseClasses = [
    'inline-flex flex-col justify-center rounded-full border transition-colors',
    compact ? 'gap-1 px-2.5 py-1 text-[11px]' : 'gap-1 px-3 py-1.5 text-xs',
    isNearCap
      ? 'border-[var(--accent-ember)]/60 bg-[rgba(48,22,14,0.82)] text-[var(--text-primary)]'
      : 'border-[var(--border-subtle)] bg-[var(--surface-glass)] text-[var(--text-primary)]',
    onClick
      ? 'cursor-pointer text-left hover:border-[var(--accent-amber)]/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]'
      : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <>
      <span className="flex items-center gap-1.5 whitespace-nowrap leading-none">
        {providerLabel ? (
          <>
            <span
              className={
                isNearCap
                  ? 'font-medium text-[var(--accent-ember)]'
                  : 'font-medium text-[var(--accent-amber-bright)]'
              }
            >
              {providerLabel}
            </span>
            <span aria-hidden="true" className="text-[var(--text-secondary)]">
              •
            </span>
          </>
        ) : null}
        <span className="tabular-nums font-medium">{formattedSpend}</span>
      </span>
      <span
        aria-hidden="true"
        className="h-1 w-full min-w-[4.5rem] overflow-hidden rounded-full bg-white/10"
      >
        <span
          data-testid="cost-badge-bar"
          data-warning={isNearCap ? 'true' : 'false'}
          className="block h-full rounded-full transition-all duration-300"
          style={{
            width: `${pct}%`,
            backgroundColor: isNearCap
              ? 'var(--accent-ember)'
              : 'var(--accent-amber)',
          }}
        />
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={computedAriaLabel}
        data-near-cap={isNearCap ? 'true' : 'false'}
        className={baseClasses}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      aria-label={computedAriaLabel}
      data-near-cap={isNearCap ? 'true' : 'false'}
      className={baseClasses}
    >
      {content}
    </span>
  );
}
