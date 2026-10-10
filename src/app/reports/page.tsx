import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listReportsByReporter } from '@/server/modules/reports/service';
import { TrustBadge } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Your reports',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Your reports, and the thing to file one.
 *
 * The reporting target list is deliberately coarse. A UI that offered a searchable directory
 * of users with a "report" button beside each one would be a harassment tool that also
 * enumerated the platform, and it would quietly undo the closed-circle privacy the messaging
 * work established. You report something you already have a link to, or a message you were
 * in a conversation about — the service enforces the second one, and this page does not offer
 * a way to skip it.
 */

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const { notice } = await searchParams;
  const db = await getDb();
  const reports = await listReportsByReporter(db, auth.userId);

  return (
    <AppShell displayName={auth.displayName} active="profile">
      <header className="mb-8">
        <p className="label-caps">Safety</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Reports</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          What you have reported, and how it went. You will always be told the outcome — a
          report that disappears silently is a report that teaches people not to file one.
        </p>
      </header>

      {notice ? (
        <p className="mb-6 rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-4 py-3 text-sm text-[var(--color-ink-secondary)]">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <section aria-labelledby="yours-heading" className="lg:col-span-2">
          <h2 id="yours-heading" className="text-sm font-semibold">
            Reports you have filed
          </h2>
          {reports.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
              None. That is fine — most of the platform is not the kind that needs them.
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {reports.map((report) => (
                <li key={report.id} className="card p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm">
                      {report.targetType.replace(/_/g, ' ').toLowerCase()} ·{' '}
                      {report.reason.replace(/_/g, ' ').toLowerCase()}
                    </p>
                    <TrustBadge level={report.status} />
                  </div>
                  <p className="mt-2 text-sm text-[var(--color-ink-secondary)]">
                    {report.description}
                  </p>
                  {report.resolution ? (
                    <p className="mt-2 rounded-md border-l-2 border-[var(--color-border-strong)] pl-3 text-sm text-[var(--color-ink-secondary)]">
                      <span className="label-caps">What we decided</span>
                      <br />
                      {report.resolution}
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-[var(--color-ink-faint)]">
                      Still open. You will hear either way.
                    </p>
                  )}
                  <p className="mt-2 text-xs text-[var(--color-ink-faint)]">
                    Filed{' '}
                    {new Date(report.createdAt).toLocaleDateString('en-GB', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside className="card p-5">
          <h2 className="text-sm font-semibold">How to report something</h2>
          <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
            <li>
              <strong className="text-[var(--color-ink-secondary)]">Use the link on the
              message.</strong> A message can only be reported by somebody who was in its
              conversation, so the reports system cannot be used to find out whether a message
              id exists.
            </li>
            <li>
              <strong className="text-[var(--color-ink-secondary)]">Describe the
              behaviour.</strong> &ldquo;Repeated aggressive messages after I asked them to
              stop&rdquo; is useful. A characterisation of somebody is not.
            </li>
            <li>
              <strong className="text-[var(--color-ink-secondary)]">Expect an answer.</strong>{' '}
              Closed as fine counts as an answer, and you will get one.
            </li>
          </ol>
          <p className="mt-4 text-xs leading-relaxed text-[var(--color-ink-faint)]">
            There is no way to list who else has been reported, and that is deliberate. A
            moderation queue sorted by reported person is a dossier, and the moderator who ends
            up holding one eventually uses it that way.
          </p>
        </aside>
      </div>
    </AppShell>
  );
}