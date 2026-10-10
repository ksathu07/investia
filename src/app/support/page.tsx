import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listPublicCampaigns, listCampaignMilestones } from '@/server/modules/support/service';
import { TrustBadge, LimitationNote } from '@/components/trust';
import { SupportCampaignForm } from '@/components/support-campaign-form';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Support',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Support campaigns.
 *
 * Every screen in this module carries the same four sentences, and they are on the page rather
 * than behind a link:
 *
 *  - **This is not an investment.** No equity, no return, no promise. The schema cannot even
 *    represent one and the campaign copy is checked for financial promises before it can be
 *    published.
 *  - **Money is released against verified work**, not against a promise or a date. A milestone
 *    the person raising the support marked complete releases nothing until somebody else
 *    verifies it.
 *  - **The person raising support cannot approve their own release.** The service refuses it.
 *  - **Raised totals are recomputed from the rows** on every load, so the figure a supporter
 *    sees cannot drift from the contributions behind it.
 *
 * A campaign awaiting review says so plainly rather than rendering as an empty page, because
 * "why can nobody see my campaign" is the question a creator arrives with.
 */

export default async function SupportPage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const db = await getDb();
  const campaigns = await listPublicCampaigns(db);

  const milestones = await Promise.all(
    campaigns.slice(0, 6).map(async (campaign) => ({
      campaign,
      rows: await listCampaignMilestones(db, campaign.id),
    })),
  );

  return (
    <AppShell displayName={auth.displayName} active="opportunities">
      <header className="mb-8">
        <p className="label-caps">Support, not investment</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Support campaigns</h1>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {campaigns.length === 0 ? (
            <div className="card p-6">
              <p className="text-sm text-[var(--color-ink-secondary)]">
                No published campaigns.
              </p>
              <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
                A campaign is invisible until a reviewer approves it, and approving one requires
                the risk disclosure to be attached. That is why this list is empty rather than
                full of drafts: nothing here is visible before somebody has checked it.
              </p>
            </div>
          ) : (
            milestones.map(({ campaign, rows }) => {
              const target = campaign.targetAmount === null ? null : Number(campaign.targetAmount);
              const raised = Number(campaign.raisedAmount ?? 0);
              const percent =
                target === null || target <= 0 ? null : Math.min(100, Math.round((raised / target) * 100));

              return (
                <article key={campaign.id} className="card p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-semibold">{campaign.title}</h2>
                    <TrustBadge level={campaign.verificationStatus} />
                  </div>
                  <p className="mt-2 text-sm text-[var(--color-ink-secondary)]">
                    {campaign.description}
                  </p>

                  {/*
                    The raised figure is recomputed from the contribution rows on every load
                    and counts released money only. A counter incremented in place is a figure
                    that drifts from the truth, and supporters would be reading it as their own
                    money.
                  */}
                  <div className="mt-4">
                    <p className="text-sm">
                      <span className="tabular text-lg">{raised.toLocaleString('en-IN')}</span>{' '}
                      <span className="text-[var(--color-ink-muted)]">{campaign.currency}</span>
                      {target !== null ? (
                        <span className="text-[var(--color-ink-muted)]">
                          {' '}
                          raised of {target.toLocaleString('en-IN')}
                        </span>
                      ) : null}
                      {percent !== null ? (
                        <span className="tabular text-[var(--color-ink-muted)]"> · {percent}%</span>
                      ) : null}
                    </p>
                    <p className="mt-1 text-xs text-[var(--color-ink-faint)]">
                      Released and completed support only. Pending contributions are not counted.
                    </p>
                  </div>

                  {rows.length > 0 ? (
                    <div className="mt-4 border-t border-[var(--color-border-subtle)] pt-3">
                      <h3 className="label-caps">What releases it</h3>
                      <ul className="mt-2 space-y-2">
                        {rows.map((milestone) => (
                          <li key={milestone.id} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                            <span>{milestone.title}</span>
                            <span className="flex items-center gap-2">
                              <span className="tabular text-xs text-[var(--color-ink-muted)]">
                                {Number(milestone.releasePercent)}%
                              </span>
                              <TrustBadge level={milestone.status} />
                            </span>
                          </li>
                        ))}
                      </ul>
                      <LimitationNote>
                        A milestone the campaign owner marked complete releases nothing. It has
                        to be verified by somebody who is not them.
                      </LimitationNote>
                    </div>
                  ) : null}

                  <p className="mt-4 text-xs leading-relaxed text-[var(--color-ink-faint)]">
                    Support raised here funds work. It is not an investment, carries no equity,
                    and returns nothing. The person raising it cannot approve their own
                    release.
                  </p>
                </article>
              );
            })
          )}
        </div>

        <aside>
          <SupportCampaignForm />
        </aside>
      </div>
    </AppShell>
  );
}