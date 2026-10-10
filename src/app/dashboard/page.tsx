import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { buildDashboard } from '@/server/modules/dashboard/service';
import { LimitationNote, ProvenanceSplit, TrustBadge, Unmeasured } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Dashboard',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * The dashboard.
 *
 * A server component that calls `buildDashboard` directly rather than fetching its own API
 * route. The read model is the same either way — one function, one place the numbers are
 * derived — but a page that fetched from itself over HTTP would double every request's
 * latency and add a cookie round-trip for no reason.
 *
 * The layout is the argument the product has been making since Phase 0, so the order is
 * deliberate: **what is real** first (the provenance split), then **what is missing**, then
 * **what has happened**. There is no hero number at the top, because the moment this screen
 * leads with a single figure, the figure becomes the product's opinion of a person.
 */
export default async function DashboardPage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const db = await getDb();
  const dashboard = await buildDashboard(db, auth.userId);

  return (
    <AppShell
      displayName={auth.displayName}
      unread={dashboard.inbox.unread}
      active="dashboard"
    >
      <header className="mb-8">
        <p className="label-caps">Your record</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          {auth.displayName}
          {dashboard.profile.headline ? (
            <span className="mt-1 block text-base font-normal text-[var(--color-ink-secondary)]">
              {dashboard.profile.headline}
            </span>
          ) : null}
        </h1>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* ------------------------------------------------ what is real */}
        <section className="card p-5 lg:col-span-2" aria-labelledby="provenance-heading">
          <h2 id="provenance-heading" className="text-sm font-semibold">
            How much of this is checked
          </h2>
          <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
            Everything below counts real records. Nothing on this page is a prediction.
          </p>

          <div className="mt-5 space-y-5">
            <ProvenanceSplit
              total={dashboard.skills.total}
              selfReported={dashboard.skills.selfReported}
              verified={dashboard.skills.verified}
              rejected={dashboard.skills.rejected}
              noun="skill claims"
            />
            <ProvenanceSplit
              total={dashboard.claims.total}
              selfReported={dashboard.claims.selfReported}
              verified={dashboard.claims.verified}
              rejected={dashboard.claims.rejected}
              noun="records"
            />
          </div>

          {dashboard.skills.unverified.length > 0 ? (
            <div className="mt-6 border-t border-[var(--color-border-subtle)] pt-5">
              <h3 className="label-caps">Claims nobody has checked</h3>
              <ul className="mt-3 flex flex-wrap gap-2">
                {dashboard.skills.unverified.map((skill) => (
                  <li key={skill.id}>
                    <TrustBadge level="SELF_REPORTED" subject={skill.name} />
                  </li>
                ))}
              </ul>
              <LimitationNote>
                A verified claim is not a better claim. It is a claim somebody else examined,
                and the difference is worth knowing before you rely on it.
              </LimitationNote>
            </div>
          ) : null}
        </section>

        {/* ------------------------------------------------ what is missing */}
        <aside className="card p-5" aria-labelledby="gaps-heading">
          <h2 id="gaps-heading" className="text-sm font-semibold">
            What is missing
          </h2>
          {dashboard.gaps.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
              Nothing outstanding that we can see.
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {dashboard.gaps.map((gap) => (
                <li key={gap.kind} className="text-sm">
                  <p className="text-[var(--color-ink-secondary)]">{gap.detail}</p>
                  <Link
                    href={gap.actionUrl}
                    className="mt-1 inline-block text-xs font-medium text-[var(--color-accent)] underline underline-offset-4"
                  >
                    Take a look
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </aside>

        {/* ------------------------------------------------ dimensions */}
        <section className="card p-5" aria-labelledby="potential-heading">
          <h2 id="potential-heading" className="text-sm font-semibold">
            Potential dimensions
          </h2>
          {dashboard.potential === null ? (
            <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
              Not computed yet. Until it is, none of these dimensions has been measured — which
              is not the same as measuring them as zero.
            </p>
          ) : (
            <>
              <p className="mt-3 text-sm text-[var(--color-ink-secondary)]">
                <span className="tabular">{dashboard.potential.measuredDimensions}</span> of 13
                measured, <span className="tabular">{dashboard.potential.unmeasuredDimensions}</span>{' '}
                not measured.
              </p>
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {dashboard.potential.unmeasured.map((key) => (
                  <li key={key}>
                    <span className="rounded border border-[var(--color-border-subtle)] px-2 py-0.5 text-xs text-[var(--color-ink-muted)]">
                      {key.replace(/_/g, ' ')}
                    </span>
                  </li>
                ))}
              </ul>
              <LimitationNote>
                Each dimension is computed on its own and reported with its own formula and
                limitations. There is deliberately no composite score across them: averaging
                would imply a single thing this platform cannot measure.
              </LimitationNote>
            </>
          )}
        </section>

        {/* ------------------------------------------------ recent activity */}
        <section className="card p-5 lg:col-span-2" aria-labelledby="activity-heading">
          <h2 id="activity-heading" className="text-sm font-semibold">
            Recent activity
          </h2>
          <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
            Every line is a record that exists. Nothing on this feed is generated.
          </p>
          {dashboard.activity.length === 0 ? (
            <p className="mt-4 text-sm text-[var(--color-ink-faint)]">Nothing recorded yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-[var(--color-border-subtle)]">
              {dashboard.activity.map((item) => (
                <li key={`${item.kind}:${item.at}:${item.detail}`} className="flex items-baseline justify-between gap-4 py-2.5">
                  <Link href={item.actionUrl} className="text-sm text-[var(--color-ink-secondary)] hover:text-[var(--color-ink-primary)]">
                    {item.detail}
                  </Link>
                  <time dateTime={item.at} className="tabular shrink-0 text-xs text-[var(--color-ink-faint)]">
                    {new Date(item.at).toLocaleDateString('en-GB', {
                      day: '2-digit',
                      month: 'short',
                    })}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ------------------------------------------------ work */}
        <aside className="card p-5" aria-labelledby="work-heading">
          <h2 id="work-heading" className="text-sm font-semibold">
            Your projects
          </h2>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">Total</dt>
              <dd className="tabular text-lg">{dashboard.work.total}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">Checked</dt>
              <dd className="tabular text-lg">{dashboard.work.verified}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">In progress</dt>
              <dd className="tabular text-lg">{dashboard.work.inProgress}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">Awaiting a check</dt>
              {/* Awaiting a check is counted separately from completed because self-declared
                  completion releases nothing and verifies nothing. */}
              <dd className="tabular text-lg">
                {dashboard.work.milestonesAwaitingVerification === 0 ? (
                  <Unmeasured reason="no milestones awaiting review" />
                ) : (
                  dashboard.work.milestonesAwaitingVerification
                )}
              </dd>
            </div>
          </dl>
          <LimitationNote>
            “Checked” means somebody other than you examined the work. Completing a milestone
            yourself does not move it.
          </LimitationNote>
        </aside>
      </div>
    </AppShell>
  );
}