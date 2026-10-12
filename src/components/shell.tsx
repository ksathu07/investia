import Link from 'next/link';

/**
 * The signed-in shell.
 *
 * Navigation only. The absence of things is the design:
 *
 *  - **No leaderboard, no ranking, no "top talent" list.** Every link here is either about
 *    your own record or about acting on something that is waiting for you. A nav that
 *    contains "Top 100" would undo the argument the rest of the product makes.
 *  - **No admin link for ordinary accounts.** Capability-gated sections appear only for
 *    people who hold them, so the interface never implies a feature is available and then
 *    refuses it.
 */

export type NavKey =
  | 'dashboard'
  | 'profile'
  | 'work'
  | 'evidence'
  | 'review'
  | 'support'
  | 'mentors'
  | 'messages'
  | 'reports'
  | 'opportunities'
  | 'notifications';

interface NavItem {
  key: NavKey;
  href: string;
  label: string;
}

const NAV: NavItem[] = [
  { key: 'dashboard', href: '/dashboard', label: 'Dashboard' },
  { key: 'profile', href: '/profiles/me', label: 'Profile' },
  { key: 'work', href: '/work', label: 'Work' },
  { key: 'evidence', href: '/evidence', label: 'Evidence' },
  { key: 'review', href: '/review', label: 'Review' },
  { key: 'support', href: '/support', label: 'Support' },
  { key: 'mentors', href: '/mentors', label: 'Mentors' },
  { key: 'messages', href: '/messages', label: 'Messages' },
  { key: 'opportunities', href: '/search', label: 'Find work' },
  { key: 'notifications', href: '/notifications', label: 'Notifications' },
];

export interface AppShellProps {
  displayName: string;
  unread?: number;
  active: NavKey;
  children: React.ReactNode;
}

export function AppShell({ displayName, unread = 0, active, children }: AppShellProps) {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-[var(--color-border-subtle)] bg-[var(--color-surface-0)]/85 backdrop-blur">
        <nav aria-label="Primary" className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-7 place-items-center rounded-md bg-[var(--color-accent)] text-xs font-bold text-[var(--color-surface-0)]"
            >
              IV
            </span>
            <span className="text-sm font-semibold tracking-[0.14em]">INVESTIO</span>
          </Link>

          <ul className="hidden items-center gap-1 sm:flex">
            {NAV.map((item) => {
              const current = item.key === active;
              return (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    aria-current={current ? 'page' : undefined}
                    className={`rounded-md px-3 py-2 text-sm transition ${
                      current
                        ? 'bg-[var(--color-surface-2)] text-[var(--color-ink-primary)]'
                        : 'text-[var(--color-ink-secondary)] hover:bg-[var(--color-surface-1)] hover:text-[var(--color-ink-primary)]'
                    }`}
                  >
                    {item.label}
                    {item.key === 'notifications' && unread > 0 ? (
                      <span className="ml-1.5 rounded-full bg-[var(--color-accent)] px-1.5 py-0.5 text-[0.625rem] font-semibold text-[var(--color-surface-0)]">
                        {unread}
                        <span className="sr-only"> unread</span>
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-[var(--color-ink-secondary)] sm:inline">
              {displayName}
            </span>
            <Link
              href="/api/auth/logout"
              className="rounded-md border border-[var(--color-border-subtle)] px-3 py-2 text-sm text-[var(--color-ink-secondary)] transition hover:bg-[var(--color-surface-1)]"
            >
              Sign out
            </Link>
          </div>
        </nav>
      </header>

      <main id="main" className="mx-auto max-w-6xl px-6 py-10">
        {children}
      </main>
    </div>
  );
}

/**
 * The shell for pages a stranger can see.
 *
 * Minimal on purpose: a public profile that carried the full signed-in nav would advertise
 * the existence of Messages, Notifications and a moderation queue to somebody with no
 * access to any of them.
 */
export function PublicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="border-b border-[var(--color-border-subtle)]">
        <nav aria-label="Primary" className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-7 place-items-center rounded-md bg-[var(--color-accent)] text-xs font-bold text-[var(--color-surface-0)]"
            >
              IV
            </span>
            <span className="text-sm font-semibold tracking-[0.14em]">INVESTIO</span>
          </Link>
          <Link
            href="/login"
            className="rounded-md px-3 py-2 text-sm text-[var(--color-ink-secondary)] transition hover:text-[var(--color-ink-primary)]"
          >
            Sign in
          </Link>
        </nav>
      </header>

      <main id="main" className="mx-auto max-w-6xl px-6 py-10">
        {children}
      </main>
    </div>
  );
}