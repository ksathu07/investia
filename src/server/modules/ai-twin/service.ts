import { and, count, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { profiles, users } from '../../db/schema/identity';
import { education, experiences, goals } from '../../db/schema/profile-content';
import { projectMilestones, projects } from '../../db/schema/projects';
import { skills, userSkills } from '../../db/schema/skills';
import { evidence } from '../../db/schema/trust';
import { buildTwinContext, type TwinContext, type TwinContextInput } from './context';

/**
 * Assembling the twin's input from the database.
 *
 * Every query here is scoped by user id and selects named columns. That is the same
 * allow-list discipline the context builder applies, enforced one layer earlier: a new
 * column on `users` cannot reach a prompt because no query selects `*`.
 *
 * One rule is enforced here rather than left to the caller: **a fact belonging to
 * somebody else is not evidence about you.** `evidence.user_id` is the *author* of an
 * artefact, not necessarily its subject's owner — a collaborator may attach evidence to
 * a project they do not own. So a user's evidence set is their own authored rows *plus*
 * rows whose subject is a claim they own, and never a row merely because somebody else
 * referenced them.
 */

export async function loadTwinContextInput(db: Db, userId: string): Promise<TwinContextInput> {
  const [profile, ownedProjects, skillRows, educationRows, experienceRows, goalRows] =
    await Promise.all([
      db
        .select({
          displayName: users.displayName,
          headline: profiles.headline,
          bio: profiles.bio,
          location: profiles.location,
          completion: profiles.profileCompletion,
        })
        .from(users)
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(eq(users.id, userId))
        .limit(1),

      db
        .select({
          id: projects.id,
          title: projects.title,
          summary: projects.summary,
          verificationStatus: projects.verificationStatus,
          technologies: projects.technologies,
          status: projects.status,
        })
        .from(projects)
        .where(eq(projects.ownerId, userId)),

      db
        .select({
          id: userSkills.id,
          name: skills.name,
          level: userSkills.level,
          context: userSkills.context,
          verificationStatus: userSkills.verificationStatus,
        })
        .from(userSkills)
        .innerJoin(skills, eq(userSkills.skillId, skills.id))
        .where(eq(userSkills.userId, userId)),

      db
        .select({
          id: education.id,
          institution: education.institution,
          degree: education.degree,
          fieldOfStudy: education.fieldOfStudy,
          verificationStatus: education.verificationStatus,
        })
        .from(education)
        .where(eq(education.userId, userId)),

      db
        .select({
          id: experiences.id,
          organizationName: experiences.organizationName,
          title: experiences.title,
          verificationStatus: experiences.verificationStatus,
        })
        .from(experiences)
        .where(eq(experiences.userId, userId)),

      db
        .select({ id: goals.id, title: goals.title, horizon: goals.horizon })
        .from(goals)
        .where(eq(goals.userId, userId)),
    ]);

  const projectList = ownedProjects;
  const projectIds = projectList.map((project) => project.id);
  const skillIds = skillRows.map((skill) => skill.id);

  const [evidenceRows, progress] = await Promise.all([
    loadOwnedEvidence(db, userId, { projectIds, skillIds }),
    projectIds.length > 0 ? loadMilestoneProgress(db, projectIds) : Promise.resolve([]),
  ]);

  const progressByProject = new Map(progress.map((row) => [row.projectId, row]));

  const [profileRow] = profile;

  return {
    userId,
    displayName: profileRow?.displayName ?? 'Unknown user',
    headline: profileRow?.headline ?? null,
    bio: profileRow?.bio ?? null,
    locationRegion: profileRow?.location ?? null,
    profileCompletionPercent: profileRow?.completion ?? 0,
    evidence: evidenceRows.map((row) => ({
      id: row.id,
      label: row.label,
      subjectType: row.subjectType,
      // `undefined` rather than `null`: the context shape distinguishes "absent" from
      // "empty", and a null here would hash differently from a field that was never set.
      detail: row.detail ?? undefined,
      verificationStatus: row.verificationStatus,
      capturedAt: row.capturedAt.toISOString(),
    })),
    projects: projectList.map((project) => {
      const stats = progressByProject.get(project.id);
      return {
        id: project.id,
        title: project.title,
        summary: project.summary ?? undefined,
        verificationStatus: project.verificationStatus,
        technologies: project.technologies,
        // Finished or abandoned work is history, not current capability. Counting an
        // abandoned project as active would inflate the twin's view of what someone is
        // doing now.
        isArchived:
          project.status === 'COMPLETED' || project.status === 'ABANDONED',
        milestoneCount: Number(stats?.total ?? 0),
        completedMilestoneCount: Number(stats?.completed ?? 0),
      };
    }),
    skills: skillRows.map((skill) => ({
      id: skill.id,
      name: skill.name,
      // `level` is the user's self-declared 1-5, deliberately kept separate from trust.
      proficiency: String(skill.level),
      verificationStatus: skill.verificationStatus,
    })),
    education: educationRows,
    experiences: experienceRows,
    goals: goalRows,
  };
}

/**
 * Evidence about claims this user owns, plus evidence they wrote themselves.
 *
 * The subject allow-list matters: without it, a collaborator's evidence about *their*
 * project would appear in the owner's twin simply because the owner attached nothing.
 */
async function loadOwnedEvidence(
  db: Db,
  userId: string,
  owned: { projectIds: readonly string[]; skillIds: readonly string[] },
) {
  // OR, not AND: a row qualifies if the user authored it *or* it is about a claim they own.
  // Using `and` here would require authorship and ownership simultaneously, which
  // silently returns nothing for every case where they differ.
  const alternatives = [eq(evidence.userId, userId)];

  if (owned.projectIds.length > 0) {
    alternatives.push(
      and(
        eq(evidence.subjectType, 'PROJECT'),
        inArray(evidence.subjectId, [...owned.projectIds]),
      )!,
    );
  }
  if (owned.skillIds.length > 0) {
    alternatives.push(
      and(
        eq(evidence.subjectType, 'USER_SKILL'),
        inArray(evidence.subjectId, [...owned.skillIds]),
      )!,
    );
  }

  return db
    .select({
      id: evidence.id,
      label: evidence.title,
      subjectType: evidence.subjectType,
      detail: evidence.detail,
      verificationStatus: evidence.verificationStatus,
      capturedAt: evidence.capturedAt,
    })
    .from(evidence)
    .where(and(or(...alternatives), isNull(evidence.revokedAt)));
}

/** Milestone totals per project, in one grouped query rather than N round-trips. */
async function loadMilestoneProgress(db: Db, projectIds: readonly string[]) {
  return db
    .select({
      projectId: projectMilestones.projectId,
      total: count(),
      completed: sql<number>`count(*) filter (where ${projectMilestones.status} in ('COMPLETE','VERIFIED'))`,
    })
    .from(projectMilestones)
    .where(inArray(projectMilestones.projectId, [...projectIds]))
    .groupBy(projectMilestones.projectId);
}

export async function buildTwinContextForUser(db: Db, userId: string): Promise<TwinContext> {
  return buildTwinContext(await loadTwinContextInput(db, userId));
}
