import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { matchOpportunitiesFor } from '@/server/modules/opportunities/service';
import { OpportunityCard } from '@/components/opportunity-card';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Opportunities',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Opportunities marketplace.
 *
 * Find work that matches your skills and interests. The matching algorithm
 * considers your claimed skills, verification status, and preferences.
 * Results are ranked by relevance, not by who paid for placement.
 */

export default async function OpportunitiesPage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const db = await getDb();
  const matches = await matchOpportunitiesFor(db, auth.userId);

  return (
    <AppShell displayName={auth.displayName} active="opportunities">
      <header className="mb-8">
        <p className="label-caps">Marketplace</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Opportunities</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          Find work that matches your skills. Results are ranked by overlap with
          your profile — not by who paid for placement.
        </p>
      </header>

      {matches.length === 0 ? (
        <div className="card p-6 text-center">
          <p className="text-sm text-[var(--color-ink-secondary)]">
            No matching opportunities yet.
          </p>
          <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
            Add skills to your profile to get better matches.
          </p>
          <Link
            href="/profiles/me"
            className="mt-4 inline-block rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)]"
          >
            Update your skills
          </Link>
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {matches.map((match) => (
            <li key={match.opportunityId}>
              <OpportunityCard match={match} />
            </li>
          ))}
        </ul>
      )}

      <p className="mt-8 text-xs text-[var(--color-ink-muted)]">
        Results ranked by skill overlap, verification status, and location match.
        Not a recommendation engine — just transparent overlap.
      </p>
    </AppShell>
  );
}