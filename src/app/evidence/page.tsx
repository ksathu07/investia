import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listEvidence, listSubmissions } from '@/server/modules/verification/service';
import { listUserSkills } from '@/server/modules/skills/service';
import { listProjects } from '@/server/modules/projects/service';
import { EvidenceForm } from '@/components/evidence-form';
import { TrustBadge, ProvenanceSplit, LimitationNote } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Evidence',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Evidence.
 *
 * This is the screen the whole product turns on. Everything else — the potential engine, the
 * match scores, the support releases — reads from this table, and every one of them treats
 * it as *unexamined* until a reviewer says otherwise. So the page leads with what is attached
 * and at what level, and it never offers a strength or a status control: the request schema
 * has no such field, because a claimant who could set either one would be able to raise their
 * own standing.
 *
 * The copy on attach is "ask somebody to check this", not "mark as verified".
 */

const PAGE_QUERY = { verifiedOnly: 'false' as const, page: 1, pageSize: 50 };

export default async function EvidencePage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const db = await getDb();
  const [evidenceResult, submissionsResult, skills, projectsResult] = await Promise.all([
    listEvidence(db, auth.userId, PAGE_QUERY),
    listSubmissions(
      db,
      { userId: auth.userId, isAdmin: false },
      { scope: 'mine', page: 1, pageSize: 50 },
    ),
    listUserSkills(db, auth.userId),
    listProjects(db, {
      ownerId: auth.userId,
      publicOnly: 'false',
      page: 1,
      pageSize: 50,
    }),
  ]);

  const rows = evidenceResult.rows;
  const verified = rows.filter((row) =>
    ['DOCUMENT_VERIFIED', 'SOURCE_VERIFIED', 'MENTOR_VERIFIED', 'ORGANIZATION_VERIFIED'].includes(
      row.verificationStatus,
    ),
  ).length;

  return (
    <AppShell displayName={auth.displayName} active="profile">
      <header className="mb-8">
        <p className="label-caps">The trust layer</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Evidence</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          What backs your claims. Attaching something is not the same as somebody checking it —
          only a reviewer can do that, and they are not you.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card p-5" aria-labelledby="split-heading">
            <h2 id="split-heading" className="text-sm font-semibold">
              What you have attached
            </h2>
            <div className="mt-4">
              <ProvenanceSplit
                total={rows.length}
                selfReported={rows.length - verified}
                verified={verified}
                noun="evidence records"
              />
            </div>
          </section>

          <section aria-labelledby="attached-heading">
            <h2 id="attached-heading" className="text-sm font-semibold">
              Attached records
            </h2>
            {rows.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
                Nothing attached yet. A claim on its own is only a claim.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {rows.map((row) => (
                  <li key={row.id} className="card p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-medium">{row.title}</p>
                      <TrustBadge level={row.verificationStatus} />
                    </div>
                    {row.detail ? (
                      <p className="mt-1 text-sm text-[var(--color-ink-secondary)]">{row.detail}</p>
                    ) : null}
                    <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
                      About {row.subjectType.replace(/_/g, ' ').toLowerCase()} ·{' '}
                      {row.sourceType.replace(/_/g, ' ').toLowerCase()}
                      {row.artifactUrl ? (
                        <>
                          {' · '}
                          <a
                            href={row.artifactUrl}
                            rel="noopener noreferrer nofollow"
                            className="text-[var(--color-accent)] underline underline-offset-4"
                          >
                            the artefact
                          </a>
                        </>
                      ) : null}
                    </p>
                    {row.revokedAt ? (
                      <p className="mt-2 text-xs text-[var(--color-critical)]">
                        Revoked. The record still exists — an approval that is withdrawn is a
                        fact about your record, not something to erase.
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="queue-heading">
            <h2 id="queue-heading" className="text-sm font-semibold">
              Requests you have made
            </h2>
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
              Somebody else decides these. You cannot approve your own request, and the request
              never offers you a strength or a status to set.
            </p>
            {submissionsResult.rows.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-ink-faint)]">None yet.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {submissionsResult.rows.map((row) => (
                  <li key={row.id} className="card p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-medium">
                        {row.subjectType.replace(/_/g, ' ').toLowerCase()}
                      </p>
                      <TrustBadge level={row.status} />
                    </div>
                    <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
                      {row.requestedMethod.replace(/_/g, ' ').toLowerCase()} · asked{' '}
                      {new Date(row.requestedAt).toLocaleDateString('en-GB', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </p>
                    {row.reviewNote ? (
                      <p className="mt-2 text-sm text-[var(--color-ink-secondary)]">
                        {row.reviewNote}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside>
          <EvidenceForm
            skills={skills.map((skill) => ({
              id: skill.id,
              skillId: skill.id,
              label: skill.skillName,
              subjectType: 'USER_SKILL' as const,
            }))}
            projects={projectsResult.rows.map((project) => ({
              id: project.id,
              label: project.title,
              subjectType: 'PROJECT' as const,
            }))}
          />
          <div className="card mt-6 p-5">
            <h2 className="text-sm font-semibold">Why you cannot set this yourself</h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
              There is deliberately no strength slider and no status picker on this page. The
              request body has no field for either, so a claimant cannot raise their own
              standing by describing it convincingly.
            </p>
            <LimitationNote>
              A verified record is not a better record. It is one somebody else examined, and
              knowing who examined it is most of the information.
            </LimitationNote>
          </div>
        </aside>
      </div>
    </AppShell>
  );
}