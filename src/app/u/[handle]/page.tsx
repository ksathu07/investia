import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { isSuperuser } from '@/server/auth/policy';
import { loadPublicProfile } from '@/server/modules/profile/public-read-model';
import { LimitationNote, TrustBadge } from '@/components/trust';
import { PublicShell } from '@/components/shell';

export const dynamic = 'force-dynamic';

/**
 * A public profile.
 *
 * Calls `loadPublicProfile` directly — the same function the API route calls — so the page
 * and the JSON can never disagree about what a stranger is allowed to see.
 *
 * Two things this page does that a profile usually does not:
 *
 *  1. **It says what is hidden and why it is not a bug.** Somebody whose experience is set to
 *     private should be able to tell that the section is missing *and* that it is their own
 *     setting, rather than concluding the site is broken. Saying "private" is also more
 *     honest than rendering an empty section that looks like an empty history.
 *  2. **Every claim carries its level.** There is no "verified" tick on a list. Each skill,
 *     project and qualification is shown at the level it has actually reached.
 */

interface PageProps {
  params: Promise<{ handle: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { handle } = await params;
  return {
    title: `@${handle}`,
    // Public profiles are the one surface on this platform meant to be found by a search
    // engine or an employer, so this one is indexable. Everything else is not.
    robots: { index: true, follow: true },
  };
}

export default async function PublicProfilePage({ params }: PageProps) {
  const { handle } = await params;
  const auth = await getRequestContext();
  const db = await getDb();

  const profile = await loadPublicProfile(db, handle, {
    userId: auth?.userId ?? null,
    isAdmin: auth ? isSuperuser(auth) : false,
  }).catch(() => null);

  if (!profile) notFound();

  const visible = new Set(profile.visibleSections);
  const identity = profile.identity;

  return (
    <PublicShell>
      <header className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight">{profile.displayName}</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">@{profile.handle}</p>
        {identity?.headline ? (
          <p className="mt-4 max-w-2xl text-lg text-[var(--color-ink-secondary)]">
            {identity.headline}
          </p>
        ) : null}
        {identity?.location ? (
          <p className="mt-2 text-sm text-[var(--color-ink-muted)]">{identity.location}</p>
        ) : null}
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {visible.has('SKILLS') && Array.isArray(profile.skills) && profile.skills.length > 0 ? (
            <Section title="Skills" note="Each claim is shown at the level it has actually reached.">
              <ul className="flex flex-wrap gap-2">
                {profile.skills.map((entry) => {
                  const skill = entry as { id: string; name: string; verificationStatus: string };
                  return (
                    <li key={skill.id}>
                      <TrustBadge level={skill.verificationStatus} subject={skill.name} />
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}

          {visible.has('PROJECTS') && Array.isArray(profile.projects) && profile.projects.length > 0 ? (
            <Section title="Projects">
              <ul className="space-y-4">
                {profile.projects.map((entry) => {
                  const project = entry as {
                    id: string;
                    title: string;
                    summary: string | null;
                    status: string;
                    milestoneProgressPercent: number;
                  };
                  return (
                    <li key={project.id} className="border-l-2 border-[var(--color-border-subtle)] pl-4">
                      <p className="font-medium">{project.title}</p>
                      {project.summary ? (
                        <p className="mt-1 text-sm text-[var(--color-ink-secondary)]">
                          {project.summary}
                        </p>
                      ) : null}
                      <p className="mt-1.5 text-xs text-[var(--color-ink-muted)]">
                        {project.status.replace(/_/g, ' ').toLowerCase()} ·{' '}
                        <span className="tabular">{project.milestoneProgressPercent}%</span> of
                        milestones complete
                      </p>
                    </li>
                  );
                })}
              </ul>
              <LimitationNote>
                Milestone progress is how much of the declared work is done. It is not a measure
                of how good the project is, and not a comparison with anybody else&apos;s.
              </LimitationNote>
            </Section>
          ) : null}

          {visible.has('EXPERIENCE') && Array.isArray(profile.experiences) && profile.experiences.length > 0 ? (
            <Section title="Experience">
              <ul className="space-y-3">
                {profile.experiences.map((entry) => {
                  const job = entry as {
                    id: string;
                    title: string;
                    organizationName: string | null;
                    verificationStatus: string;
                  };
                  return (
                    <li key={job.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{job.title}</span>
                      {job.organizationName ? (
                        <span className="text-sm text-[var(--color-ink-secondary)]">
                          at {job.organizationName}
                        </span>
                      ) : null}
                      <TrustBadge level={job.verificationStatus} />
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}

          {visible.has('EDUCATION') && Array.isArray(profile.education) && profile.education.length > 0 ? (
            <Section title="Education">
              <ul className="space-y-3">
                {profile.education.map((entry) => {
                  const record = entry as {
                    id: string;
                    institution: string | null;
                    degree: string | null;
                    verificationStatus: string;
                  };
                  return (
                    <li key={record.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{record.degree ?? 'Qualification'}</span>
                      {record.institution ? (
                        <span className="text-sm text-[var(--color-ink-secondary)]">
                          {record.institution}
                        </span>
                      ) : null}
                      <TrustBadge level={record.verificationStatus} />
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}
        </div>

        <aside className="space-y-6">
          {/*
            Sections this person has chosen to keep private are named rather than silently
            absent. A stranger seeing a shorter profile should be able to tell it is a
            setting and not a broken page - and the owner should never have to wonder
            whether a section vanished.
          */}
          <section className="card p-5" aria-labelledby="visibility-heading">
            <h2 id="visibility-heading" className="text-sm font-semibold">
              What this profile shows
            </h2>
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
              Each section is the owner&apos;s choice. Anything not listed is set to private.
            </p>
            <ul className="mt-3 space-y-1 text-xs">
              {['IDENTITY', 'SKILLS', 'PROJECTS', 'EXPERIENCE', 'EDUCATION'].map((section) => (
                <li key={section} className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full"
                    style={{
                      backgroundColor: visible.has(section as never)
                        ? 'var(--color-trust-mentor)'
                        : 'var(--color-trust-unverified)',
                    }}
                  />
                  <span className={visible.has(section as never) ? '' : 'text-[var(--color-ink-faint)]'}>
                    {section.toLowerCase()}
                  </span>
                  <span className="sr-only">
                    {visible.has(section as never) ? ' — public' : ' — private, by the owner’s choice'}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="card p-5">
            <h2 className="text-sm font-semibold">How to read this profile</h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
              A claim here is a statement somebody made. When it carries a level other than
              self-reported, somebody else examined the evidence behind it — and the level says
              who, and how far.
            </p>
            <LimitationNote>
              This platform does not assign scores, rankings or percentiles to people. There is
              no overall grade on this page, and there will not be one added.
            </LimitationNote>
            <Link
              href="/"
              className="mt-4 inline-block text-xs font-medium text-[var(--color-accent)] underline underline-offset-4"
            >
              How INVESTIO works
            </Link>
          </section>
        </aside>
      </div>
    </PublicShell>
  );
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  const id = title.toLowerCase();
  return (
    <section className="card p-5" aria-labelledby={id}>
      <h2 id={id} className="text-sm font-semibold">
        {title}
      </h2>
      {note ? <p className="mt-1 text-xs text-[var(--color-ink-muted)]">{note}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}