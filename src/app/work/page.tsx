import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listProjects } from '@/server/modules/projects/service';
import { listUserSkills } from '@/server/modules/skills/service';
import { SkillClaimForm } from '@/components/skill-claim-form';
import { TrustBadge, ProvenanceSplit, LimitationNote } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Your work',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Your work and your skills.
 *
 * Health and progress are **read, never entered**. There is no field for them anywhere on
 * this page, because both are derived from the milestones underneath — a form that let
 * somebody type their own project health would make every downstream number built on it a
 * self-report. The derived values are labelled with what they are derived *from* for the same
 * reason: "78%" with no provenance is a claim; "78%, from 7 of 9 milestones completed" is a
 * fact you can check.
 */

const PAGE_QUERY = {
  ownerId: '',
  publicOnly: 'false' as const,
  page: 1,
  pageSize: 50,
};

export default async function WorkPage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const db = await getDb();
  const [projectsResult, skills] = await Promise.all([
    listProjects(db, { ...PAGE_QUERY, ownerId: auth.userId }),
    listUserSkills(db, auth.userId),
  ]);

  const verifiedSkills = skills.filter((skill) =>
    ['DOCUMENT_VERIFIED', 'SOURCE_VERIFIED', 'MENTOR_VERIFIED', 'ORGANIZATION_VERIFIED'].includes(
      skill.verificationStatus,
    ),
  ).length;

  return (
    <AppShell displayName={auth.displayName} active="profile">
      <header className="mb-8">
        <p className="label-caps">What you have done</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Your work</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          Projects and skills. Everything here starts as your own description, and the numbers
          underneath are read from the detail rather than typed by you.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section aria-labelledby="projects-heading">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="projects-heading" className="text-sm font-semibold">
                Projects
              </h2>
              <Link
                href="/api/projects"
                className="text-xs text-[var(--color-ink-muted)] underline underline-offset-4"
              >
                API
              </Link>
            </div>

            {projectsResult.rows.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
                No projects yet. A project with milestones is the strongest thing you can put
                evidence against.
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {projectsResult.rows.map((project) => (
                  <li key={project.id} className="card p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-medium">{project.title}</p>
                      <TrustBadge level={project.verificationStatus} />
                    </div>
                    {project.summary ? (
                      <p className="mt-1 text-sm text-[var(--color-ink-secondary)]">
                        {project.summary}
                      </p>
                    ) : null}

                    {/*
                      Progress and health are derived, and the read view exposes only the
                      derived figures — there is no milestone count here to show, and inventing
                      one from the percentage would be arithmetic dressed up as provenance.
                      Each number says what it comes from, because a bare percentage is a
                      claim and "from milestones and pace" is a fact you can check underneath.
                    */}
                    <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <dt className="text-xs text-[var(--color-ink-muted)]">
                          Milestone progress
                        </dt>
                        <dd className="tabular mt-0.5 text-lg">
                          {project.milestoneProgressPercent}%
                        </dd>
                        <dd className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
                          from the milestones beneath it
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--color-ink-muted)]">
                          Delivery health
                        </dt>
                        <dd className="tabular mt-0.5 text-lg">{project.healthScore}</dd>
                        <dd className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
                          from milestones and pace
                        </dd>
                      </div>
                    </dl>

                    <LimitationNote>
                      Both figures are recomputed from the milestones every time this page is
                      loaded. There is nowhere on this page to type either one — and health
                      describes the project&apos;s delivery, not its importance or the worth of
                      whoever built it.
                    </LimitationNote>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="skills-heading">
            <h2 id="skills-heading" className="text-sm font-semibold">
              Skills you have claimed
            </h2>
            <div className="mt-4">
              <ProvenanceSplit
                total={skills.length}
                selfReported={skills.length - verifiedSkills}
                verified={verifiedSkills}
                noun="skill claims"
              />
            </div>
            {skills.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
                None claimed yet.
              </p>
            ) : (
              <ul className="mt-4 flex flex-wrap gap-2">
                {skills.map((skill) => (
                  <li key={skill.id}>
                    <TrustBadge level={skill.verificationStatus} subject={skill.skillName} />
                  </li>
                ))}
              </ul>
            )}
            <LimitationNote>
              A skill claim here is a statement you made. It carries no weight until somebody
              else examines the evidence behind it, and the matching that uses it will say so
              when it ranks somebody above you.
            </LimitationNote>
          </section>
        </div>

        <aside>
          <SkillClaimForm />
          <div className="card mt-6 p-5">
            <h2 className="text-sm font-semibold">Why some of this is read-only</h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
              Milestone progress, delivery health and profile completeness are all derived from
              the rows underneath them. None of them can be typed, on this page or anywhere
              else — the write schemas have no field for any of them.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
              That is not a missing feature. If you could set them, every number built on top
              would be a self-report wearing a decimal point.
            </p>
          </div>
        </aside>
      </div>
    </AppShell>
  );
}