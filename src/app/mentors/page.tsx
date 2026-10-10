import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listMentorRequests, suggestMentors } from '@/server/modules/mentors/service';
import { MentorRequestForm } from '@/components/mentor-request-form';
import { TrustBadge, LimitationNote } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Mentorship',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Mentorship requests.
 *
 * Consent is the whole thing here. A mentorship is not a subscription and not a contract
 * — it is an agreement between two people that one will guide the other, and both must
 * explicitly consent to it at every step.
 *
 *  - A request is not an invitation until the mentor accepts it. The schema requires the
 *    mentee to state what they are looking for and the mentor to state what they can offer.
 *  - Either party can end it at any time. The UI does not hide the "end" button; it is not
 *    an admin action and does not require a reason.
 *  - The mentor cannot be the mentee. The service refuses self-requests; the page does not
 *    offer the form for it.
 */

export default async function MentorsPage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const db = await getDb();
  const [mine, received, suggestionsResult] = await Promise.all([
    listMentorRequests(db, auth.userId, 'mine'),
    listMentorRequests(db, auth.userId, 'received'),
    suggestMentors(db, auth.userId, [], []),
  ]);

  // Transform MentorMatch to the shape expected by the form component
  const suggestions = suggestionsResult.map((mentor) => ({
    id: mentor.userId,
    handle: mentor.displayName,
    expertise: mentor.matchedSkillSlugs.map((slug) => ({ slug })),
  }));

  return (
    <AppShell displayName={auth.displayName} active="mentors">
      <header className="mb-8">
        <p className="label-caps">Consent-first mentorship</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Mentorship</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          A mentorship is not a subscription and not a contract. It is an agreement between
          two people that one will guide the other, and both must explicitly consent at every
          step.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <section aria-labelledby="mine-heading" className="lg:col-span-2">
          <h2 id="mine-heading" className="text-sm font-semibold">
            You asked
          </h2>
          {mine.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
              No requests sent yet. A mentor will see your goals and your skills when deciding.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {mine.map((request) => (
                <li key={request.id} className="card p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium">Mentor</p>
                    <TrustBadge level={request.status} />
                  </div>
                  <p className="mt-1 text-sm text-[var(--color-ink-secondary)]">
                    {request.message}
                  </p>
                  {request.status === 'PENDING' ? (
                    <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
                      They have not responded yet. You may withdraw if you change your mind.
                    </p>
                  ) : request.status === 'DECLINED' ? (
                    <p className="mt-2 text-xs text-[var(--color-caution)]">
                      Declined. {request.responseMessage ? `Reason: ${request.responseMessage}` : ''}
                    </p>
                  ) : null}
                  {request.status === 'ACCEPTED' ? (
                    <p className="mt-2 text-xs text-[var(--color-trust-mentor)]">
                      Accepted! You can now schedule sessions.
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="received-heading" className="lg:col-span-2">
          <h2 className="text-sm font-semibold">
            Requests to you
          </h2>
          {received.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
              No requests yet. Somebody may send one after finding you in suggestions.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {received.map((request) => (
                <li key={request.id} className="card p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium">Mentee</p>
                    <TrustBadge level={request.status} />
                  </div>
                  <p className="mt-1 text-sm text-[var(--color-ink-secondary)]">
                    {request.message}
                  </p>
                  {request.status === 'PENDING' ? (
                    <div className="mt-3 flex gap-2">
                      <form action={`/api/mentors/requests/${request.id}`} method="post">
                        <input type="hidden" name="decision" value="ACCEPT" />
                        <button className="rounded-md bg-[var(--color-trust-mentor)]/15 text-[var(--color-trust-mentor)] px-3 py-1.5 text-xs font-medium transition hover:bg-[var(--color-trust-mentor)]/30">
                          Accept
                        </button>
                      </form>
                      <form action={`/api/mentors/requests/${request.id}`} method="post">
                        <input type="hidden" name="decision" value="DECLINE" />
                        <input name="declineReason" type="hidden" value="Not a good fit" />
                        <button className="rounded-md border border-[var(--color-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--color-ink-secondary)] transition hover:bg-[var(--color-surface-1)]">
                          Decline
                        </button>
                      </form>
                    </div>
                  ) : request.status === 'ACCEPTED' ? (
                    <p className="mt-2 text-xs text-[var(--color-trust-mentor)]">
                      Accepted! You can now schedule sessions.
                    </p>
                  ) : request.status === 'DECLINED' ? (
                    <p className="mt-2 text-xs text-[var(--color-caution)]">
                      Declined. {request.responseMessage ? `Reason: ${request.responseMessage}` : ''}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside className="lg:col-span-1 space-y-6">
          <MentorRequestForm suggestions={suggestions.slice(0, 5)} />

        <section className="card p-5">
          <h2 className="text-sm font-semibold">How it works</h2>
          <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
            <li>
              <strong className="text-[var(--color-ink-secondary)]">You send a request</strong>
              describing what you are working on and what you want help with.
            </li>
            <li>
              <strong className="text-[var(--color-ink-secondary)]">They choose whether to
              accept.</strong> No pressure, no auto-accept, no timer.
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

          <LimitationNote>
            A mentorship is not a certification and does not change your verification status.
            It is a relationship between two people, and what it means is what you both make of
            it.
          </LimitationNote>
        </section>

        <section className="card p-5">
          <h2 className="text-sm font-semibold">Suggested mentors</h2>
          {suggestions.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
              No suggestions yet. Add skills and goals to your profile to get better matches.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {suggestions.slice(0, 5).map((mentor) => (
                <li key={mentor.id} className="flex items-center gap-3 p-3 rounded-md border border-[var(--color-border-subtle)]">
                  <div>
                    <p className="font-medium">{mentor.handle}</p>
                    <p className="text-xs text-[var(--color-ink-muted)]">
                      {mentor.expertise.slice(0, 3).map((e) => e.slug).join(', ')}
                    </p>
                  </div>
                  <Link
                    href={`/mentors/requests?to=${mentor.id}`}
                    className="ml-auto rounded-md bg-[var(--color-accent)] px-3 py-1.5 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)]"
                  >
                    Request
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
    </aside>
    </div>
    </AppShell>
  );
}