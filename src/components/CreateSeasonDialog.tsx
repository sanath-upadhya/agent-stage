'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatUsd } from './CostBadge';

export interface CartridgeSummary {
  id: string;
  mode: 'A' | 'B' | 'C' | 'D' | 'E';
  title: string;
  subtitle?: string;
  tagline?: string;
  cast?: Array<{ id: string }>;
}

export interface CreateSeasonDialogProps {
  open: boolean;
  onClose: () => void;
  cartridges: CartridgeSummary[];
  onCreated?: (seasonId: string) => void;
}

const DEFAULT_CARTRIDGE_ID = 'outwit-island';
const DEFAULT_BUDGET_USD = 0.4;
const MIN_BUDGET_USD = 0.05;
const MAX_BUDGET_USD = 2.0;

function randomSeed(): number {
  return Math.floor(Math.random() * 999_999) + 1;
}

export function CreateSeasonDialog({
  open,
  onClose,
  cartridges,
  onCreated,
}: CreateSeasonDialogProps) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const cartridgeFieldId = useId();
  const seedFieldId = useId();
  const budgetFieldId = useId();

  const defaultCartridge =
    cartridges.find((c) => c.id === DEFAULT_CARTRIDGE_ID)?.id ??
    cartridges[0]?.id ??
    DEFAULT_CARTRIDGE_ID;

  const [cartridgeId, setCartridgeId] = useState<string>(defaultCartridge);
  const [providerMode, setProviderMode] = useState<'mock' | 'auto'>('mock');
  const [seedInput, setSeedInput] = useState<string>('');
  const [budgetUsd, setBudgetUsd] = useState<number>(DEFAULT_BUDGET_USD);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const effectiveCartridgeId =
    cartridges.length === 0 ||
    cartridges.some((cartridge) => cartridge.id === cartridgeId)
      ? cartridgeId
      : defaultCartridge;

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

  // Progressive-enhancement fallback for light-dismiss when closedBy is unsupported (e.g. Safari, jsdom).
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
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const handleNativeClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    setErrorMessage(null);
    if (open) {
      onClose();
    }
  };

  const handleCancelClick = () => {
    setErrorMessage(null);
    const dialog = dialogRef.current;
    if (dialog && dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    } else {
      onClose();
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    setErrorMessage(null);

    const trimmedSeed = seedInput.trim();
    let parsedSeed: number | undefined;
    if (trimmedSeed.length > 0) {
      const asNum = Number(trimmedSeed);
      if (!Number.isInteger(asNum) || !Number.isFinite(asNum)) {
        setErrorMessage('Seed must be a whole number.');
        return;
      }
      parsedSeed = asNum;
    }

    const selectedCartridge = cartridges.find(
      (c) => c.id === effectiveCartridgeId,
    );
    const payload: {
      mode: 'A';
      cartridgeId: string;
      seed?: number;
      budgetUsd: number;
      forceMock: boolean;
    } = {
      mode: selectedCartridge?.mode === 'A' ? 'A' : 'A',
      cartridgeId: effectiveCartridgeId,
      budgetUsd,
      forceMock: providerMode === 'mock',
    };

    if (parsedSeed !== undefined) {
      payload.seed = parsedSeed;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch('/api/seasons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        let message = `Could not create season (${response.status}).`;
        try {
          const data = (await response.json()) as {
            error?: { message?: string } | string;
            message?: string;
          };
          if (typeof data?.error === 'string') {
            message = data.error;
          } else if (data?.error && typeof data.error.message === 'string') {
            message = data.error.message;
          } else if (typeof data?.message === 'string') {
            message = data.message;
          }
        } catch {
          // Keep default status error message.
        }
        setErrorMessage(message);
        return;
      }

      const data = (await response.json()) as {
        season?: { id?: string };
        id?: string;
      };
      const createdId = data?.season?.id ?? data?.id;
      if (!createdId) {
        setErrorMessage('Season was created, but no season ID was returned.');
        return;
      }

      onCreated?.(createdId);
      handleCancelClick();
      router.push(`/seasons/${createdId}`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Network error while creating season.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedCartridge = cartridges.find(
    (c) => c.id === effectiveCartridgeId,
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleNativeClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="stage-dialog glass-panel m-auto w-[min(92vw,32rem)] rounded-2xl p-0 text-[var(--text-primary)] open:block"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5 p-6">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-amber)]">
              Launch Stage
            </p>
            <h1
              id={titleId}
              className="mt-1 text-xl font-semibold tracking-tight text-[var(--text-primary)]"
            >
              Create New Season
            </h1>
          </div>
          <button
            type="button"
            onClick={handleCancelClick}
            aria-label="Close dialog"
            className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            Close
          </button>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="rounded-xl border border-[var(--accent-ember)]/70 bg-[rgba(120,38,18,0.35)] px-3.5 py-2.5 text-sm text-[var(--text-primary)]"
          >
            {errorMessage}
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <label
            htmlFor={cartridgeFieldId}
            className="text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]"
          >
            Scenario Cartridge
          </label>
          <select
            id={cartridgeFieldId}
            name="cartridgeId"
            value={effectiveCartridgeId}
            onChange={(event) => setCartridgeId(event.target.value)}
            autoFocus
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg-deep)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent-amber)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-amber)]/30"
          >
            {cartridges.length > 0 ? (
              cartridges.map((cartridge) => (
                <option key={cartridge.id} value={cartridge.id}>
                  {cartridge.title} (Mode {cartridge.mode})
                </option>
              ))
            ) : (
              <option value={DEFAULT_CARTRIDGE_ID}>
                Outwit Island (Mode A)
              </option>
            )}
          </select>
          {selectedCartridge?.tagline ? (
            <p className="text-xs text-[var(--text-secondary)]">
              {selectedCartridge.tagline}
            </p>
          ) : null}
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]">
            Provider Mode
          </legend>
          <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label
              className={[
                'flex cursor-pointer flex-col gap-1 rounded-xl border p-3 transition-colors',
                providerMode === 'mock'
                  ? 'border-[var(--accent-amber)] bg-[rgba(229,154,56,0.14)]'
                  : 'border-[var(--border-subtle)] bg-[var(--surface-bg-deep)]/70 hover:border-[var(--border-strong)]',
              ].join(' ')}
            >
              <span className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <input
                  type="radio"
                  name="providerMode"
                  value="mock"
                  checked={providerMode === 'mock'}
                  onChange={() => setProviderMode('mock')}
                  className="accent-[var(--accent-amber)]"
                />
                MockBrain
              </span>
              <span className="pl-5 text-xs text-[var(--text-secondary)]">
                Deterministic / Free ($0.00)
              </span>
            </label>

            <label
              className={[
                'flex cursor-pointer flex-col gap-1 rounded-xl border p-3 transition-colors',
                providerMode === 'auto'
                  ? 'border-[var(--accent-amber)] bg-[rgba(229,154,56,0.14)]'
                  : 'border-[var(--border-subtle)] bg-[var(--surface-bg-deep)]/70 hover:border-[var(--border-strong)]',
              ].join(' ')}
            >
              <span className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <input
                  type="radio"
                  name="providerMode"
                  value="auto"
                  checked={providerMode === 'auto'}
                  onChange={() => setProviderMode('auto')}
                  className="accent-[var(--accent-amber)]"
                />
                Auto Router
              </span>
              <span className="pl-5 text-xs text-[var(--text-secondary)]">
                Live LLMs with fallback chain
              </span>
            </label>
          </div>
        </fieldset>

        <div className="flex flex-col gap-2">
          <label
            htmlFor={seedFieldId}
            className="text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]"
          >
            Seed (optional)
          </label>
          <div className="flex gap-2">
            <input
              id={seedFieldId}
              name="seed"
              type="number"
              step="1"
              inputMode="numeric"
              value={seedInput}
              onChange={(event) => setSeedInput(event.target.value)}
              placeholder="Random if blank"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg-deep)] px-3.5 py-2 text-sm tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/60 focus:border-[var(--accent-amber)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-amber)]/30"
            />
            <button
              type="button"
              onClick={() => setSeedInput(String(randomSeed()))}
              className="shrink-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg-deep)]/80 px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-amber)]/70 hover:text-[var(--accent-amber-bright)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
            >
              Randomize
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={budgetFieldId}
              className="text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]"
            >
              Budget Cap (USD)
            </label>
            <span className="text-sm font-semibold tabular-nums text-[var(--accent-amber-bright)]">
              {formatUsd(budgetUsd)}
            </span>
          </div>
          <input
            id={budgetFieldId}
            name="budgetUsd"
            type="range"
            min={MIN_BUDGET_USD}
            max={MAX_BUDGET_USD}
            step={0.05}
            value={budgetUsd}
            onChange={(event) => setBudgetUsd(Number(event.target.value))}
            className="w-full accent-[var(--accent-amber)]"
          />
          <div className="flex justify-between text-[11px] tabular-nums text-[var(--text-secondary)]">
            <span>{formatUsd(MIN_BUDGET_USD)}</span>
            <span>Default {formatUsd(DEFAULT_BUDGET_USD)}</span>
            <span>{formatUsd(MAX_BUDGET_USD)}</span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--border-subtle)] pt-4">
          <button
            type="button"
            onClick={handleCancelClick}
            disabled={isSubmitting}
            className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="rounded-xl bg-[var(--accent-amber)] px-4 py-2 text-sm font-semibold text-[#15110b] shadow-lg shadow-[var(--accent-amber)]/20 transition-colors hover:bg-[var(--accent-amber-bright)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? 'Launching…' : 'Launch Season'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
