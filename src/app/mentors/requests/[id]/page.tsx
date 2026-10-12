import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { getMentorRequest } from '@/server/modules/mentors/service';
import { TrustBadge } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Mentorship request',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * A mentorship request detail page.
 *
 * The page shows the request detail and allows the mentor to accept or decline.
 * It is only accessible to the mentor or the mentee — the service enforces this.
 */

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function MentorRequestPage({ params }: PageProps) {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const { id } = await params;
  const db = await getDb();
  const request = await getMentorRequest(db, id, auth.userId);

  if (!request) {
    return (
      <AppShell displayName={auth.displayName} active="mentors">
        <header className="mb-8">
          <p className="label-caps">Mentorship</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Request not found</h1>
        </header>
        <div className="card max-w-2xl p-6">
          <p className="text-sm text-[var(--color-ink-secondary)]">
            This request does not exist or you do not have access to it.
          </p>
          <a
            href="/mentors"
            className="mt-4 inline-block text-xs text-[var(--color-accent)] underline underline-offset-4"
          >
            Back to mentors
          </a>
        </div>
      </AppShell>
    );
  }

  const _isMentor = request.mentorProfileId !== null;

  return (
    <AppShell displayName={auth.displayName} active="mentors">
      <header className="mb-8">
        <Link
          href="/mentors"
          className="mb-4 flex items-center gap-2.5 text-sm text-[var(--color-ink-muted)]"
        >
          ← Back to mentorship
        </Link>
        <p className="label-caps">Mentorship</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          {request.status === 'PENDING' ? 'Pending request' : request.status}
        </h1>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card p-5" aria-labelledby="request-detail-heading">
            <h2 id="request-detail-heading" className="text-sm font-semibold">
              Request detail
            </h2>

            <dl className="mt-4 space-y-3 text-sm">
              <div>
                <dt className="text-xs text-[var(--color-ink-muted)]">From</dt>
                <dd className="font-medium">{request.menteeHandle}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--color-ink-muted)]">To</dt>
                <dd className="font-medium">{request.mentorHandle ?? 'Mentor'}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--color-ink-muted)]">Status</dt>
                <dd><TrustBadge level={request.status} /></dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--color-ink-muted)]">Focus</dt>
                <dd className="text-[var(--color-ink-secondary)]">{request.message}</dd>
              </div>
              {request.responseMessage ? (
                <div>
                  <dt className="text-xs text-[var(--color-ink-muted)]">Response</dt>
                  <dd className="text-[var(--color-ink-secondary)]">{request.responseMessage}</dd>
                </div>
              ) : null}
            </dl>

            {request.status === 'PENDING' ? (
              <div className="mt-6 border-t border-[var(--color-border-subtle)] pt-4">
                <h3 className="text-sm font-semibold">Your decision</h3>
                <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
                  Accepting starts the mentorship. Declining sends a brief reason.
                </p>

                <form
                  action={`/api/mentors/requests/${request.id}`}
                  method="post"
                  className="mt-4 space-y-3"
                >
                  <input type="hidden" name="decision" value="ACCEPT" />
                  <button className="rounded-md bg-[var(--color-trust-mentor)]/15 text-[var(--color-trust-mentor)] px-3 py-1.5 text-xs font-medium transition hover:bg-[var(--color-trust-mentor)]/30">
                    Accept
                  </button>
                </form>

                <form
                  action={`/api/mentors/requests/${request.id}`}
                  method="post"
                >
                  <input type="hidden" name="decision" value="DECLINE" />
                  <label className="block text-sm">
                    Decline reason
                    <textarea
                      name="declineReason"
                      required
                      minLength={10}
                      maxLength={500}
                      rows={3}
                      className="mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none"
                    />
                  </label>
                  <button
                    type="submit"
                    className="mt-2 rounded-md border border-[var(--color-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--color-ink-secondary)] transition hover:bg-[var(--color-surface-1)]"
                  >
                    Decline
                  </button>
                </form>
              </div>
            ) : null}
          </section>

          {request.status === 'ACCEPTED' ? (
            <section className="mt-6 card p-5">
              <h2 className="text-sm font-semibold">Next steps</h2>
              <p className="mt-2 text-sm text-[var(--color-ink-secondary)]">
                The mentorship has started. You can now schedule sessions from the
                mentorship dashboard.
              </p>
              <a
                href={`/mentors/sessions?request=${request.id}`}
                className="mt-4 inline-block rounded-md bg-[var(--color-trust-mentor)] px-3 py-1.5 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-trust-mentor)]/80"
              >
                Schedule a session
              </a>
            </section>
          ) : null}

          {request.status === 'DECLINED' ? (
            <section className="mt-6 card p-5">
              <h2 className="text-sm font-semibold text-[var(--color-caution)]">
                Request declined
              </h2>
              <p className="mt-2 text-sm text-[var(--color-ink-secondary)]">
                {request.responseMessage ? `Reason: ${request.responseMessage}` : 'No reason given.'}
              </p>
              <p className="mt-3 text-xs text-[var(--color-ink-muted)]">
                You can send a new request to another mentor if you still want help.
              </p>
            </section>
          ) : null}
        </div>

        <aside className="space-y-6">
          <section className="card p-5">
            <h2 className="text-sm font-semibold">How this works</h2>
            <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
              <li>
                <strong className="text-[var(--color-ink-secondary)]">The mentor decides.</strong>
                No pressure, no timer, no auto-accept.
              </li>
              <li>
                <strong className="text-[var(--color-ink-secondary)]">Either can end it at any
                time.</strong> No contract, no notice period, no awkward conversation required.
              </li>
              <li>
                <strong className="text-[var(--color-ink-secondary)]">You cannot request
                yourself.</strong> The service refuses it, and the suggestions here never include
                you.
              </li>
            </ol>

            <div className="mt-4 p-3 rounded-md bg-[var(--color-surface-1)] text-xs leading-relaxed text-[var(--color-ink-muted)]">
              A mentorship is not a certification and does not change your verification status.
              It is a relationship between two people, and what it means is what you both make of
              it.
            </div>
          </section>

          <section className="card p-5">
            <h2 className="text-sm font-semibold">What a decision means</h2>
            <ul className="mt-2 space-y-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
              <li>
                <strong className="text-[var(--color-ink-secondary)]">It is permanent.</strong>
                The ledger is append-only. A later decision adds a record; it does not replace
                this one.
              </li>
              <li>
                <strong className="text-[var(--color-ink-secondary)]">It is attributed.</strong>
                Your name is on it, permanently, and the mentee can see it.
              </li>
              <li>
                <strong className="text-[var(--color-ink-secondary)]">You cannot review your
                own.</strong> The service refuses self-requests, and the page does not offer the
                form for it.
              </li>
              <li>
                <strong className="text-[var(--color-ink-secondary)]">One document does not
                verify a profile.</strong> Accepting a request starts a mentorship; it does not
                verify any of the mentee&apos;s claims.
              </li>
            </ul>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}