import Link from 'next/link';

export default async function SeasonStagePlaceholderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-x-clip bg-[var(--surface-bg-deep)] p-6 text-[var(--text-primary)]">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url('/design/tribal-night.jpg')" }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(10,14,19,0.72) 0%, rgba(10,14,19,0.88) 100%)',
        }}
      />

      <main className="glass-panel relative z-10 w-full max-w-lg rounded-2xl p-8 text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--accent-amber)]">
          Stage Placeholder
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
          Season Ready
        </h1>
        <p className="mt-3 text-sm text-[var(--text-secondary)]">
          Loaded season ID:{' '}
          <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-xs text-[var(--accent-amber-bright)]">
            {id}
          </span>
        </p>
        <p className="mt-3 text-xs text-[var(--text-secondary)]">
          The interactive 2.5D diorama stage and 4-tab HUD arrive in Task 3.2.
        </p>
        <div className="mt-6">
          <Link
            href="/"
            className="inline-flex items-center rounded-full border border-[var(--border-strong)] bg-white/5 px-5 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-amber)] hover:text-[var(--accent-amber-bright)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
          >
            ← Back to Launcher
          </Link>
        </div>
      </main>
    </div>
  );
}
