import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listReports } from '@/server/modules/reports/service';
import { TrustBadge } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Admin - Reports',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * The admin reports queue.
 *
 * Every report here is a request for the platform to look at something. The queue is
 * oldest-first, unresolved-only by default. A queue sorted newest-first buries the
 * oldest report, which is the one whose reporter has been waiting longest.
 *
 * There is deliberately no filter by who has been reported. A moderation list keyed by
 * who has been reported is a dossier, and the moderator who ends up holding one
 * eventually uses it. The queue is for working a report, not for profiling an account.
 */

export default async function AdminReportsPage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const db = await getDb();
  const { rows } = await listReports(db, {
    status: ['OPEN', 'REVIEWING'],
    limit: 50,
    offset: 0,
  });

  return (
    <AppShell displayName={auth.displayName} active="reports">
      <header className="mb-8">
        <p className="label-caps">Admin</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Reports queue</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          Oldest first. The oldest report is the one whose reporter has been waiting
          longest and has heard nothing.
        </p>
      </header>

      {rows.length === 0 ? (
        <div className="card p-6">
          <p className="text-sm text-[var(--color-ink-secondary)]">
            Nothing waiting. Every report has been resolved or dismissed.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id} className="card p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">
                  {row.targetType.replace(/_/g, ' ').toLowerCase()}
                </p>
                <TrustBadge level={row.status} />
              </div>
              <p className="mt-1 text-sm text-[var(--color-ink-secondary)]">
                {row.description}
              </p>
              <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
                Reported by {row.reporterId} ·{' '}
                {new Date(row.createdAt).toLocaleDateString('en-GB', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                <a
                  href={`/api/admin/reports/${row.id}/resolve`}
                  className="rounded-md border border-[var(--color-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--color-ink-secondary)] transition hover:bg-[var(--color-surface-1)]"
                >
                  Review
                </a>
                <a
                  href={`/reports/${row.id}`}
                  className="rounded-md border border-[var(--color-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--color-ink-secondary)] transition hover:bg-[var(--color-surface-1)]"
                >
                  View report
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}