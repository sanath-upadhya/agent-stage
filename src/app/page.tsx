export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-6">
      <section className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-glass)] p-8 text-center backdrop-blur-md">
        <h1 className="text-3xl font-semibold tracking-tight text-[var(--accent-amber-bright)]">
          agent-stage
        </h1>
        <p className="mt-3 text-sm text-[var(--text-secondary)]">
          Multi-agent LLM social-simulation platform. Project bootstrap is
          complete.
        </p>
        <p className="mt-4 text-xs text-[var(--text-secondary)]">
          Health endpoint:{' '}
          <a
            href="/api/health"
            className="text-[var(--accent-amber)] underline hover:text-[var(--accent-amber-bright)]"
          >
            /api/health
          </a>
        </p>
      </section>
    </main>
  );
}
