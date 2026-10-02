import Link from 'next/link';

export function LandingNav() {
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--color-border-subtle)] bg-[var(--color-surface-0)]/85 backdrop-blur">
      <nav
        aria-label="Primary"
        className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4"
      >
        <Link href="/" className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="grid size-7 place-items-center rounded-md bg-[var(--color-accent)] text-xs font-bold text-[var(--color-surface-0)]"
          >
            IV
          </span>
          <span className="text-sm font-semibold tracking-[0.14em]">INVESTIO</span>
        </Link>
        <div className="flex items-center gap-2">
          <Link
            href="/login"
            className="rounded-md px-3 py-2 text-sm text-[var(--color-ink-secondary)] transition hover:text-[var(--color-ink-primary)]"
          >
            Sign in
          </Link>
          <Link
            href="/register"
            className="rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)]"
          >
            Get started
          </Link>
        </div>
      </nav>
    </header>
  );
}