import { and, count, eq, isNull, ne } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { profileLinks, profiles, users } from '../../db/schema/identity';
import { userSkills } from '../../db/schema/skills';
import { projectMilestones, projects } from '../../db/schema/projects';
import {
  achievements,
  assessments,
  certifications,
  education,
  experiences,
  goals,
  learningActivities,
} from '../../db/schema/profile-content';
import { evidence } from '../../db/schema/trust';
import { AppError } from '../../lib/errors';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import {
  computeProfileCompletion,
  type CompletenessInput,
  type CompletionResult,
} from './completion';
import {
  loadSectionVisibility,
  resolveVisibleSections,
  saveSectionVisibility,
  type ProfileSectionName,
} from './privacy';
import type { ProfileSection, Visibility } from './schemas';

/**
 * Profile service.
 *
 * Invariants enforced here:
 *  - `profile_completion` and every `verification_status` are DERIVED. No request
 *    payload can set them — the schemas are `.strict()` and have no such field, so
 *    a client sending one is rejected rather than silently ignored.
 *  - Ownership is checked with `assertCanOn`, so possessing `profile:write:self`
 *    never grants access to somebody else's record.
 *  - Contact details are absent from the public read model entirely — not filtered
 *    in the UI, not present in the payload.
 */

export interface ProfileIdentity {
  userId: string;
  handle: string;
  displayName: string;
}

const identityColumns = {
  userId: users.id,
  handle: users.handle,
  displayName: users.displayName,
};

export async function loadIdentityByHandle(db: Db, handle: string): Promise<ProfileIdentity> {
  const [row] = await db
    .select(identityColumns)
    .from(users)
    .where(and(eq(users.handle, handle.toLowerCase()), ne(users.status, 'DEACTIVATED')))
    .limit(1);

  if (!row) throw AppError.notFound('Profile');
  return row;
}

export async function loadIdentityById(db: Db, userId: string): Promise<ProfileIdentity> {
  const [row] = await db.select(identityColumns).from(users).where(eq(users.id, userId)).limit(1);
  if (!row) throw AppError.notFound('User');
  return row;
}

export async function getProfileRow(db: Db, userId: string) {
  const [row] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  return row ?? null;
}

/* -------------------------------------------------------------------------- */
/* Completeness                                                                */
/* -------------------------------------------------------------------------- */

/** Postgres `count()` arrives as a string; normalise it to a number. */
function scalarCount(rows: { count: number }[]): number {
  return Number(rows[0]?.count ?? 0);
}

/**
 * Gather every input the completeness function needs.
 *
 * Runs as concurrent single-row aggregates rather than one wide join: each table is
 * small per user, and this keeps the query planner's job trivial. At the scale this
 * runs (one profile page view), that is cheaper than a 12-table join.
 */
export async function loadCompletenessInput(db: Db, userId: string): Promise<CompletenessInput> {
  const [
    profileRows,
    linkCount,
    skillCount,
    verifiedSkillCount,
    projectCount,
    milestoneCount,
    educationCount,
    experienceCount,
    achievementCount,
    goalCount,
    learningCount,
    assessmentCount,
    certificationCount,
    evidenceCount,
  ] = await Promise.all([
    db
      .select({
        headline: profiles.headline,
        bio: profiles.bio,
        avatarUrl: profiles.avatarUrl,
        location: profiles.location,
      })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1),
    db.select({ count: count() }).from(profileLinks).where(eq(profileLinks.userId, userId)),
    db.select({ count: count() }).from(userSkills).where(eq(userSkills.userId, userId)),
    db
      .select({ count: count() })
      .from(userSkills)
      .where(
        and(
          eq(userSkills.userId, userId),
          ne(userSkills.verificationStatus, 'UNVERIFIED'),
          ne(userSkills.verificationStatus, 'SELF_REPORTED'),
        ),
      ),
    db.select({ count: count() }).from(projects).where(eq(projects.ownerId, userId)),
    db
      .select({ count: count() })
      .from(projectMilestones)
      .innerJoin(projects, eq(projectMilestones.projectId, projects.id))
      .where(eq(projects.ownerId, userId)),
    db.select({ count: count() }).from(education).where(eq(education.userId, userId)),
    db.select({ count: count() }).from(experiences).where(eq(experiences.userId, userId)),
    db.select({ count: count() }).from(achievements).where(eq(achievements.userId, userId)),
    db.select({ count: count() }).from(goals).where(eq(goals.userId, userId)),
    db.select({ count: count() }).from(learningActivities).where(eq(learningActivities.userId, userId)),
    db.select({ count: count() }).from(assessments).where(eq(assessments.userId, userId)),
    db.select({ count: count() }).from(certifications).where(eq(certifications.userId, userId)),
    db
      .select({ count: count() })
      .from(evidence)
      .where(and(eq(evidence.userId, userId), isNull(evidence.revokedAt))),
  ]);

  const profile = profileRows[0];
  const present = (value: string | null | undefined): boolean =>
    typeof value === 'string' && value.trim().length > 0;

  return {
    hasHeadline: present(profile?.headline),
    hasBio: present(profile?.bio),
    hasAvatar: present(profile?.avatarUrl),
    hasLocation: present(profile?.location),
    linkCount: scalarCount(linkCount),
    skillCount: scalarCount(skillCount),
    verifiedSkillCount: scalarCount(verifiedSkillCount),
    projectCount: scalarCount(projectCount),
    milestoneCount: scalarCount(milestoneCount),
    // Progress is measured by the project health computation, not by completeness.
    completedMilestoneCount: 0,
    educationCount: scalarCount(educationCount),
    experienceCount: scalarCount(experienceCount),
    achievementCount: scalarCount(achievementCount),
    goalCount: scalarCount(goalCount),
    learningActivityCount: scalarCount(learningCount),
    assessmentCount: scalarCount(assessmentCount),
    certificationCount: scalarCount(certificationCount),
    evidenceCount: scalarCount(evidenceCount),
  };
}

export async function getCompletion(db: Db, userId: string): Promise<CompletionResult> {
  return computeProfileCompletion(await loadCompletenessInput(db, userId));
}

/** Recompute and persist. Called after every profile-affecting mutation. */
export async function recomputeProfileCompletion(
  db: Db,
  userId: string,
): Promise<CompletionResult> {
  const result = computeProfileCompletion(await loadCompletenessInput(db, userId));
  await db
    .update(profiles)
    .set({ profileCompletion: result.percent, updatedAt: new Date() })
    .where(eq(profiles.userId, userId));
  return result;
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

export interface ProfileUpdateInput {
  displayName?: string;
  headline?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  coverUrl?: string | null;
  location?: string | null;
  timezone?: string | null;
  currentFocus?: string | null;
  interests?: string[];
  languages?: string[];
}

export interface UpdateProfileResult {
  profile: typeof profiles.$inferSelect | null;
  completion: CompletionResult;
}

export async function updateProfile(
  db: Db,
  userId: string,
  input: ProfileUpdateInput,
  meta: { requestId?: string | undefined } = {},
): Promise<UpdateProfileResult> {
  const identity = await loadIdentityById(db, userId);

  // `undefined` means "no change"; `null` means "clear". The distinction is
  // preserved deliberately so a partial update can blank a field.
  const profileFields: Partial<typeof profiles.$inferInsert> = {};
  if (input.headline !== undefined) profileFields.headline = input.headline;
  if (input.bio !== undefined) profileFields.bio = input.bio;
  if (input.avatarUrl !== undefined) profileFields.avatarUrl = input.avatarUrl;
  if (input.coverUrl !== undefined) profileFields.coverUrl = input.coverUrl;
  if (input.location !== undefined) profileFields.location = input.location;
  if (input.timezone !== undefined) profileFields.timezone = input.timezone;
  if (input.currentFocus !== undefined) profileFields.currentFocus = input.currentFocus;
  if (input.interests !== undefined) profileFields.interests = input.interests;
  if (input.languages !== undefined) profileFields.languages = input.languages;

  if (Object.keys(profileFields).length > 0) {
    await db
      .update(profiles)
      // Drizzle's `$inferInsert` widens nullable columns to `unknown`; this is the
      // single point where that typing is reconciled with the actual column set.
      .set(profileFields)
      .where(eq(profiles.userId, userId));
  }

  if (input.displayName !== undefined && input.displayName !== identity.displayName) {
    await db
      .update(users)
      .set({ displayName: input.displayName, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  const completion = await recomputeProfileCompletion(db, userId);

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.PROFILE_UPDATED,
    actorId: userId,
    requestId: meta.requestId,
    targetType: 'USER',
    targetId: userId,
    // Field names only — values can contain personal data and do not belong in a log.
    metadata: { fields: Object.keys(input) },
  });

  return { profile: await getProfileRow(db, userId), completion };
}

/* -------------------------------------------------------------------------- */
/* Privacy                                                                     */
/* -------------------------------------------------------------------------- */

export async function getPrivacy(
  db: Db,
  userId: string,
): Promise<{ section: ProfileSection; visibility: Visibility }[]> {
  const map = await loadSectionVisibility(db, userId);
  return [...map.entries()].map(([section, visibility]) => ({ section, visibility }));
}

export async function updatePrivacy(
  db: Db,
  userId: string,
  sections: { section: ProfileSection; visibility: Visibility }[],
): Promise<{ section: ProfileSection; visibility: Visibility }[]> {
  await saveSectionVisibility(db, userId, sections);
  return getPrivacy(db, userId);
}

/**
 * Resolve which sections a specific viewer may see.
 *
 * `viewerId` is null for anonymous callers and `isAdmin` is only ever true for
 * moderators. Both are explicit parameters rather than inferred, so an
 * unauthenticated request cannot accidentally take the privileged path.
 */
export async function visibleSectionsFor(
  db: Db,
  ownerId: string,
  viewer: { userId: string | null; isAdmin: boolean },
): Promise<Set<ProfileSectionName>> {
  const map = await loadSectionVisibility(db, ownerId);
  return resolveVisibleSections(map, viewer, ownerId);
}

/* -------------------------------------------------------------------------- */
/* Links                                                                       */
/* -------------------------------------------------------------------------- */

export async function listLinks(db: Db, userId: string) {
  return db
    .select()
    .from(profileLinks)
    .where(eq(profileLinks.userId, userId))
    .orderBy(profileLinks.sortOrder, profileLinks.createdAt);
}

export async function createLink(
  db: Db,
  userId: string,
  input: { label: string; url: string; kind: string; visibility: Visibility },
) {
  const [row] = await db.insert(profileLinks).values({ userId, ...input }).returning();
  if (!row) throw AppError.internal('Failed to create link');
  await recomputeProfileCompletion(db, userId);
  return row;
}

export async function updateLink(
  db: Db,
  userId: string,
  linkId: string,
  input: Partial<{ label: string; url: string; kind: string; visibility: Visibility; sortOrder: number }>,
) {
  const [row] = await db
    .update(profileLinks)
    .set({ ...input, updatedAt: new Date() })
    .where(and(eq(profileLinks.id, linkId), eq(profileLinks.userId, userId)))
    .returning();
  // Someone else's link is reported as "not found" so its existence is not disclosed.
  if (!row) throw AppError.notFound('Link');
  return row;
}

export async function deleteLink(db: Db, userId: string, linkId: string): Promise<void> {
  const removed = await db
    .delete(profileLinks)
    .where(and(eq(profileLinks.id, linkId), eq(profileLinks.userId, userId)))
    .returning({ id: profileLinks.id });
  if (removed.length === 0) throw AppError.notFound('Link');
  await recomputeProfileCompletion(db, userId);
}

/* -------------------------------------------------------------------------- */
/* Section records                                                             */
/* -------------------------------------------------------------------------- */

/**
 * User-owned profile sections.
 *
 * These are written out per section rather than behind a shared generic helper.
 * Drizzle's table types are not usable through a generic parameter — `.from()`
 * and `.delete()` reject it — so a "DRY" version would require `any` for the
 * table, which would trade the strongest typing requirement in the codebase for
 * a few saved lines. Each function is short, fully typed, and applies the
 * `userId` predicate unconditionally, so no code path can read or modify
 * another person's record.
 *
 * A row owned by somebody else is reported as `404`, never `403`: a `403` would
 * confirm the record exists, which is itself a disclosure.
 */

export async function listEducation(db: Db, userId: string) {
  return db
    .select()
    .from(education)
    .where(eq(education.userId, userId))
    .orderBy(education.endDate);
}

export async function getEducation(db: Db, userId: string, id: string) {
  const [row] = await db
    .select()
    .from(education)
    .where(and(eq(education.id, id), eq(education.userId, userId)))
    .limit(1);
  if (!row) throw AppError.notFound('Education record');
  return row;
}

export async function deleteEducation(db: Db, userId: string, id: string): Promise<void> {
  const removed = await db
    .delete(education)
    .where(and(eq(education.id, id), eq(education.userId, userId)))
    .returning({ id: education.id });
  if (removed.length === 0) throw AppError.notFound('Education record');
  await recomputeProfileCompletion(db, userId);
}

export async function listExperiences(db: Db, userId: string) {
  return db
    .select()
    .from(experiences)
    .where(eq(experiences.userId, userId))
    .orderBy(experiences.startDate);
}

export async function getExperience(db: Db, userId: string, id: string) {
  const [row] = await db
    .select()
    .from(experiences)
    .where(and(eq(experiences.id, id), eq(experiences.userId, userId)))
    .limit(1);
  if (!row) throw AppError.notFound('Experience');
  return row;
}

export async function deleteExperience(db: Db, userId: string, id: string): Promise<void> {
  const removed = await db
    .delete(experiences)
    .where(and(eq(experiences.id, id), eq(experiences.userId, userId)))
    .returning({ id: experiences.id });
  if (removed.length === 0) throw AppError.notFound('Experience');
  await recomputeProfileCompletion(db, userId);
}

export async function listAchievements(db: Db, userId: string) {
  return db
    .select()
    .from(achievements)
    .where(eq(achievements.userId, userId))
    .orderBy(achievements.achievedOn);
}

export async function getAchievement(db: Db, userId: string, id: string) {
  const [row] = await db
    .select()
    .from(achievements)
    .where(and(eq(achievements.id, id), eq(achievements.userId, userId)))
    .limit(1);
  if (!row) throw AppError.notFound('Achievement');
  return row;
}

export async function deleteAchievement(db: Db, userId: string, id: string): Promise<void> {
  const removed = await db
    .delete(achievements)
    .where(and(eq(achievements.id, id), eq(achievements.userId, userId)))
    .returning({ id: achievements.id });
  if (removed.length === 0) throw AppError.notFound('Achievement');
  await recomputeProfileCompletion(db, userId);
}

export async function listGoals(db: Db, userId: string) {
  return db.select().from(goals).where(eq(goals.userId, userId)).orderBy(goals.horizon);
}

export async function getGoal(db: Db, userId: string, id: string) {
  const [row] = await db
    .select()
    .from(goals)
    .where(and(eq(goals.id, id), eq(goals.userId, userId)))
    .limit(1);
  if (!row) throw AppError.notFound('Goal');
  return row;
}

export async function deleteGoal(db: Db, userId: string, id: string): Promise<void> {
  const removed = await db
    .delete(goals)
    .where(and(eq(goals.id, id), eq(goals.userId, userId)))
    .returning({ id: goals.id });
  if (removed.length === 0) throw AppError.notFound('Goal');
  await recomputeProfileCompletion(db, userId);
}