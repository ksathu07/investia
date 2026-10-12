import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { getCampaign, listCampaignMilestones } from '@/server/modules/support/service';
import { TrustBadge, LimitationNote } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Admin - Campaign review',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Admin campaign review.
 *
 * The decision to publish a support campaign is the point where the platform says
 * "this is safe for supporters". The copy on this page is the last line of defence
 * before that decision is recorded.
 *
 * - The owner cannot review their own campaign (enforced by the service).
 * - A rejection must include a note the creator can act on.
 * - Approval attaches the required risk disclosure in the same statement.
 * - The reviewer sees the milestones and their ladder, so they can judge whether
 *   the release plan is realistic.
 */

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function CampaignReviewPage({ params }: PageProps) {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const { id } = await params;
  const db = await getDb();
  const [campaign, milestones] = await Promise.all([
    getCampaign(db, id),
    listCampaignMilestones(db, id),
  ]);

  if (campaign.state !== 'PENDING') {
    return (
      <AppShell displayName={auth.displayName} active="support">
        <header className="mb-8">
          <p className="label-caps">Admin</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Campaign review</h1>
        </header>
        <div className="card max-w-2xl p-6">
          <p className="text-sm text-[var(--color-ink-secondary)]">
            This campaign is already <span className="font-medium">{campaign.state.toLowerCase()}</span>.
          </p>
          <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
            Only pending campaigns can be reviewed here.
          </p>
          <Link
            href="/admin/support/campaigns"
            className="mt-4 inline-block text-xs text-[var(--color-accent)] underline underline-offset-4"
          >
            Back to queue
          </Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell displayName={auth.displayName} active="support">
      <header className="mb-8">
        <p className="label-caps">Admin</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          Review: {campaign.title}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          This campaign is pending. Your decision will attach the risk disclosure and make it
          public, or cancel it with a reason the creator can act on.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card p-5" aria-labelledby="campaign-detail-heading">
            <h2 id="campaign-detail-heading" className="text-sm font-semibold">
              Campaign detail
            </h2>
            <p className="mt-1 text-sm text-[var(--color-ink-secondary)]">
              {campaign.description}
            </p>
            <p className="mt-4 text-sm text-[var(--color-ink-secondary)]">
              <span className="tabular">{Number(campaign.targetAmount ?? 0).toLocaleString('en-IN')}</span>
              <span className="text-[var(--color-ink-muted)]"> {campaign.currency}</span>
              <span className="text-[var(--color-ink-muted)]"> target</span>
            </p>
            {campaign.narrative ? (
              <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
                {campaign.narrative}
              </p>
            ) : null}
            <p className="mt-3 text-xs text-[var(--color-ink-faint)]">
              Kind: {campaign.supportKind.replace(/_/g, ' ').toLowerCase()}
            </p>
          </section>

          <section className="card p-5" aria-labelledby="milestones-heading">
            <h2 id="milestones-heading" className="text-sm font-semibold">
              Milestones & release ladder
            </h2>
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
              The ladder must sum to 100%. A milestone the campaign owner marked complete
              releases nothing — it must be verified by somebody else.
            </p>
            <ul className="mt-3 space-y-2">
              {milestones.map((ms) => (
                <li key={ms.id} className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>{ms.title}</span>
                  <span className="flex items-center gap-2">
                    <span className="tabular text-xs text-[var(--color-ink-muted)]">
                      {Number(ms.releasePercent)}%
                    </span>
                    <TrustBadge level={ms.status} />
                  </span>
                </li>
              ))}
            </ul>
            <LimitationNote>
              A milestone the campaign owner marked complete releases nothing — it must be
              verified by somebody who is not them.
            </LimitationNote>
          </section>

          <section className="card p-5">
            <h2 className="text-sm font-semibold">Financial promise guard</h2>
<p className="mt-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
                This is the gate. Approving makes this campaign public with the required risk
                disclosure attached. Rejecting cancels it and sends the creator a reason they
                can act on. Both are recorded to the audit log with your name.
              </p>
              <p className="mt-3 text-xs leading-relaxed text-[var(--color-ink-muted)]">
                Phrasings that trigger rejection include: &ldquo;guaranteed returns&rdquo;,
                &ldquo;risk-free&rdquo;, &ldquo;fixed return&rdquo;, &ldquo;profit share&rdquo;,
                &ldquo;monthly income guaranteed&rdquo;.
              </p>
            </section>
        </div>

        <aside className="space-y-6">
          <section className="card p-5">
            <h2 className="text-sm font-semibold">Your decision</h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
              This is the gate. Approving makes this campaign public with the required risk
              disclosure attached. Rejecting cancels it and sends the creator a reason they
              can act on. Both are recorded to the audit log with your name.
            </p>

            <form
              action={`/api/admin/support/campaigns/${campaign.id}/review`}
              method="post"
              className="mt-4 space-y-4"
            >
              <fieldset>
                <legend className="text-xs font-semibold text-[var(--color-ink-secondary)]">
                  Decision
                </legend>
                <div className="mt-2 flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="radio" name="decision" value="APPROVE" required />
                    Approve
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="radio" name="decision" value="REJECT" />
                    Reject
                  </label>
                </div>
              </fieldset>

              <label className="block text-sm">
                Note
                <textarea
                  name="note"
                  rows={4}
                  maxLength={2000}
                  className="mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none"
                  placeholder="Required for rejection. Optional for approval."
                  aria-describedby="note-help"
                />
                <span id="note-help" className="mt-1 block text-xs text-[var(--color-ink-muted)]">
                  A rejection without a note gives the creator nothing to act on. An approval
                  without a note is fine — the campaign speaks for itself.
                </span>
              </label>

              <p role="alert" aria-live="assertive" className="mt-2 min-h-5 text-xs text-[var(--color-critical)]">
                {''}
              </p>

              <button
                type="submit"
                className="mt-4 w-full rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)]"
              >
                Record decision
              </button>
            </form>
          </section>

          <section className="card p-5">
            <h2 className="text-sm font-semibold">What this campaign asks for</h2>
            <ul className="mt-2 space-y-1 text-xs text-[var(--color-ink-muted)]">
              <li>Kind: {campaign.supportKind.replace(/_/g, ' ').toLowerCase()}</li>
              <li>
                Target: {campaign.targetAmount
                  ? Number(campaign.targetAmount).toLocaleString('en-IN') + ' ' + campaign.currency
                  : 'No target'}
              </li>
              <li>Currency: {campaign.currency}</li>
              <li>Kind: {campaign.supportKind.replace(/_/g, ' ').toLowerCase()}</li>
            </ul>
          </section>

          <section className="card p-5">
            <h2 className="text-sm font-semibold">What the creator cannot do</h2>
            <ul className="mt-2 space-y-1 text-xs text-[var(--color-ink-muted)]">
              <li>Approve their own campaign — the service refuses it.</li>
              <li>Set a return, ROI or profit share — the schema has no field for it.</li>
              <li>Publish without the risk disclosure — the schema requires it on approval.</li>
              <li>Release money without verified work — milestones need a separate verifier.</li>
            </ul>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}