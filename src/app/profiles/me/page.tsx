import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import {
  getPrivacy,
  getProfileRow,
  loadCompletenessInput,
  recomputeProfileCompletion,
} from '@/server/modules/profile/service';
import { PROFILE_SECTIONS } from '@/server/modules/profile/privacy';
import { ProfileEditor, PrivacyControls } from '@/components/profile-editor';
import { ProvenanceSplit } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Your profile',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Your own profile.
 *
 * Two halves, and the order is the argument:
 *
 *  - **What you have claimed**, with the checked/own-word split above the editor. The editor
 *    is not the first thing on this page because "add more claims" is not the most useful
 *    thing this platform can tell somebody.
 *  - **Who can see it**, below. The privacy controls are not a settings sub-page buried three
 *    clicks deep, because a section nobody can find is a section nobody checks. Each control
 *    says plainly what it does and what happens by default.
 */

export default async function ProfilePage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const db = await getDb();
  const [profile, privacy, completeness] = await Promise.all([
    getProfileRow(db, auth.userId),
    getPrivacy(db, auth.userId),
    loadCompletenessInput(db, auth.userId),
  ]);
  // Derived, never assigned: the number stored on the profile is recomputed from the rows.
  const completion = await recomputeProfileCompletion(db, auth.userId);

  const visibility = new Map(privacy.map((row) => [row.section, row.visibility]));

  return (
    <AppShell displayName={auth.displayName} active="profile">
      <header className="mb-8">
        <p className="label-caps">Your record</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Your profile</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          What you claim, and who can see it. Everything you add here starts as your own
          words.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card p-5" aria-labelledby="split-heading">
            <h2 id="split-heading" className="text-sm font-semibold">
              How much of this has been checked
            </h2>
            <div className="mt-4">
              <ProvenanceSplit
                total={completeness.skillCount + completeness.projectCount + completeness.educationCount + completeness.experienceCount}
                selfReported={
                  completeness.skillCount +
                  completeness.projectCount +
                  completeness.educationCount +
                  completeness.experienceCount -
                  completeness.verifiedSkillCount
                }
                verified={completeness.verifiedSkillCount}
                noun="claims"
              />
              <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
                {completeness.evidenceCount} evidence record
                {completeness.evidenceCount === 1 ? '' : 's'} attached. Evidence is what a
                reviewer examines; a claim on its own is only a claim.
              </p>
              <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
                Your record is {completion.percent}% complete. That measures how much of the
                record exists, not what you are worth.
              </p>
            </div>
          </section>

          <ProfileEditor
            defaults={{
              headline: profile?.headline ?? '',
              bio: profile?.bio ?? '',
              location: profile?.location ?? '',
              currentFocus: profile?.currentFocus ?? '',
            }}
          />
        </div>

        <aside>
          <PrivacyControls
            sections={PROFILE_SECTIONS.map((section) => ({
              section,
              visibility: visibility.get(section) ?? 'PUBLIC',
            }))}
          />
        </aside>
      </div>
    </AppShell>
  );
}