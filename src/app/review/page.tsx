import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listSubmissions, listEvidence } from '@/server/modules/verification/service';
import { methodsForRoles } from '@/server/modules/verification/status';
import { DecisionForm } from '@/components/decision-form';
import { TrustBadge, LimitationNote } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Review queue',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * The reviewer queue.
 *
 * The screen is built around three facts a reviewer must not have to remember:
 *
 *  1. **You cannot review your own claim.** The service refuses it; the page does not offer
 *     the form for one, because offering a form that cannot succeed is worse than not offering
 *     it.
 *  2. **The method options are your roles', not the platform's.** `methodsForRoles` is what
 *     renders this list, so a talent user sees no queue at all and an organisation sees only
 *     the methods that genuinely speak for it. A mentor cannot attest on an organisation's
 *     behalf, and this is where that becomes obvious rather than an error message later.
 *  3. **An approval must state the resulting level.** The schema requires it and the form asks
 *     for it, because "approved" without a level would be an approval of nothing.
 *
 * A decision is an append-only ledger entry. Nothing here can be edited afterwards, and a
 * revoked approval lowers the claim rather than erasing the fact that it was given.
 */

export default async function ReviewQueuePage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const methods = methodsForRoles(auth.roles);
  const db = await getDb();

  if (methods.length === 0) {
    return (
      <AppShell displayName={auth.displayName} active="evidence">
        <header className="mb-8">
          <p className="label-caps">Trust</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Review queue</h1>
        </header>
        <div className="card max-w-2xl p-6">
          <p className="text-sm text-[var(--color-ink-secondary)]">
            Nothing here for you. Reviewing needs a role that gives you standing over somebody
            else&apos;s work — a mentor, an organisation, or an administrator.
          </p>
          <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
            This is not a permissions message dressed as an empty state. A talent account
            genuinely has no method it may attest with, and the platform says so rather than
            showing a queue it will refuse every entry in.
          </p>
        </div>
      </AppShell>
    );
  }

  const [queueResult, ownEvidence] = await Promise.all([
    listSubmissions(
      db,
      { userId: auth.userId, isAdmin: auth.roles.includes('ADMIN') },
      { scope: 'queue', page: 1, pageSize: 50 },
    ),
    listEvidence(db, auth.userId, {
      verifiedOnly: 'false',
      page: 1,
      pageSize: 50,
    }),
  ]);

  // Own claims are filtered here as well as in the service. The service is what enforces it;
  // this is so the reviewer is not shown a form that will be refused.
  const ownSubjectIds = new Set(ownEvidence.rows.map((row) => `${row.subjectType}:${row.subjectId}`));
  const queue = queueResult.rows.filter(
    (row) => !ownSubjectIds.has(`${row.subjectType}:${row.subjectId}`),
  );

  return (
    <AppShell displayName={auth.displayName} active="evidence">
      <header className="mb-8">
        <p className="label-caps">Trust</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Review queue</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          Claims other people have asked somebody to check. What you approve is written to an
          append-only ledger and attributed to you by name.
        </p>
        <p className="mt-3 text-xs text-[var(--color-ink-muted)]">
          You may attest with: {methods.map((m) => m.replace(/_/g, ' ').toLowerCase()).join(', ')}.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <section aria-labelledby="queue-heading" className="lg:col-span-2">
          <h2 id="queue-heading" className="text-sm font-semibold">
            Waiting for a decision
          </h2>
          {queue.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
              Nothing waiting. New requests arrive when somebody attaches evidence and asks for
              it to be checked.
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {queue.map((row) => (
                <li key={row.id} className="card p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium">
                      {row.subjectType.replace(/_/g, ' ').toLowerCase()}
                    </p>
                    <TrustBadge level={row.status} />
                  </div>
                  <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
                    Asked for{' '}
                    {row.requestedMethod.replace(/_/g, ' ').toLowerCase()} ·{' '}
                    {new Date(row.requestedAt).toLocaleDateString('en-GB', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </p>
                  {row.note ? (
                    <p className="mt-2 text-sm text-[var(--color-ink-secondary)]">{row.note}</p>
                  ) : null}

                  <DecisionForm submissionId={row.id} allowedMethods={methods} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside className="space-y-6">
          <section className="card p-5">
            <h2 className="text-sm font-semibold">What a decision means</h2>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
              <li>
                <strong className="text-[var(--color-ink-secondary)]">It is permanent.</strong>{' '}
                The ledger is append-only. A later decision adds a record; it does not edit
                this one.
              </li>
              <li>
                <strong className="text-[var(--color-ink-secondary)]">It is attributed.</strong>{' '}
                Your name is on it, permanently, and the person who asked can see it.
              </li>
              <li>
                <strong className="text-[var(--color-ink-secondary)]">You cannot review your
                own.</strong> Those entries are not in this list.
              </li>
              <li>
                <strong className="text-[var(--color-ink-secondary)]">One document does not
                verify a profile.</strong> Approving evidence raises that record alone. Other
                artefacts on the same claim stay self-reported until somebody checks them
                too.
              </li>
            </ul>
            <LimitationNote>
              Rejecting is a real answer and the person will see your reason. &ldquo;Not
              accepted&rdquo; is not a softer version of &ldquo;not looked at yet&rdquo;.
            </LimitationNote>
          </section>

          <section className="card p-5">
            <h2 className="text-sm font-semibold">Revoking</h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
              If an approval turns out to be wrong, it is revoked — not deleted. The claim drops
              back to whatever the remaining ledger entries support, and the fact that an
              approval was given and withdrawn stays visible.
            </p>
            <Link
              href="/api/verification/records"
              className="mt-3 inline-block text-xs text-[var(--color-accent)] underline underline-offset-4"
            >
              Records API
            </Link>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}