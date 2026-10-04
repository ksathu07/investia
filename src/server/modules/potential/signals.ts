import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  assessments,
  education,
  experiences,
  goals,
  learningActivities,
} from '../../db/schema/profile-content';
import { projectMilestones, projectMembers, projects } from '../../db/schema/projects';
import { skills, userSkills } from '../../db/schema/skills';
import { evidence } from '../../db/schema/trust';
import { weightedProgress } from '../projects/health';
import type { EngineInput, ProjectSignal } from './dimensions';

/**
 * Loading the signals the engine measures.
 *
 * The same discipline as the twin context builder: every query names its columns, so a new
 * column on a profile table cannot reach the engine merely by existing. What the engine
 * sees is an explicit list, and it is a list someone chose.
 *
 * Two derivations happen here rather than in `dimensions.ts`:
 *
 *  - **Project progress** reuses `weightedProgress` from the project health module, so the
 *    engine and the project page cannot disagree about how far along a project is. Two
 *    definitions of "progress" would make every score on this platform arguable.
 *  - **Assessment scores** are normalised against `maxScore`, and a record with no
 *    `maxScore` yields `null` rather than an assumed denominator.
 */

export async function loadEngineInput(db: Db, userId: string, now: Date): Promise<EngineInput> {
  // Projects first, because the milestone and membership queries are scoped by their ids.
  // Everything else fans out in parallel after that.
  const projectRows = await db
    .select({
      id: projects.id,
      title: projects.title,
      status: projects.status,
      technologies: projects.technologies,
      verificationStatus: projects.verificationStatus,
      startedOn: projects.startedOn,
      completedOn: projects.completedOn,
      createdAt: projects.createdAt,
      lastActivityAt: projects.lastActivityAt,
    })
    .from(projects)
    .where(eq(projects.ownerId, userId));

  const projectIds = projectRows.map((row) => row.id);

  const [memberRows, learningRows, assessmentRows, experienceRows, educationRows, skillRows, goalRows, evidenceRows] =
    await Promise.all([
      // Memberships for this user's own projects. Scoped through the owner rather than by
      // "projects I am a member of", because the engine measures what the person owns.
      projectIds.length > 0
        ? db
            .select({
              projectId: projectMembers.projectId,
              userId: projectMembers.userId,
              memberRole: projectMembers.memberRole,
            })
            .from(projectMembers)
            .where(inArray(projectMembers.projectId, projectIds))
        : Promise.resolve([]),

      db
        .select({
          id: learningActivities.id,
          activityType: learningActivities.activityType,
          completed: learningActivities.completed,
          hoursLogged: learningActivities.hoursLogged,
          progressPercent: learningActivities.progressPercent,
          completedOn: learningActivities.completedOn,
          startedOn: learningActivities.startedOn,
        })
        .from(learningActivities)
        .where(eq(learningActivities.userId, userId)),

      db
        .select({
          id: assessments.id,
          assessmentType: assessments.assessmentType,
          score: assessments.score,
          maxScore: assessments.maxScore,
          passed: assessments.passed,
          administeredBy: assessments.administeredBy,
          takenAt: assessments.takenAt,
        })
        .from(assessments)
        .where(eq(assessments.userId, userId)),

      db
        .select({
          id: experiences.id,
          experienceType: experiences.experienceType,
          startDate: experiences.startDate,
          endDate: experiences.endDate,
          verificationStatus: experiences.verificationStatus,
        })
        .from(experiences)
        .where(eq(experiences.userId, userId)),

      db
        .select({
          id: education.id,
          gradeValue: education.gradeValue,
          gradeScale: education.gradeScale,
          verificationStatus: education.verificationStatus,
        })
        .from(education)
        .where(eq(education.userId, userId)),

      db
        .select({
          id: userSkills.id,
          level: userSkills.level,
          yearsExperience: userSkills.yearsExperience,
          verificationStatus: userSkills.verificationStatus,
          isFeatured: userSkills.isFeatured,
          category: skills.category,
        })
        .from(userSkills)
        .innerJoin(skills, eq(userSkills.skillId, skills.id))
        .where(eq(userSkills.userId, userId)),

      db
        .select({
          id: goals.id,
          horizon: goals.horizon,
          progressPercent: goals.progressPercent,
          status: goals.status,
        })
        .from(goals)
        .where(eq(goals.userId, userId)),

      db
        .select({ id: evidence.id, verificationStatus: evidence.verificationStatus })
        .from(evidence)
        .where(and(eq(evidence.userId, userId), sql`${evidence.revokedAt} is null`)),
    ]);

  const milestoneRows =
    projectIds.length > 0
      ? await db
          .select({
            projectId: projectMilestones.projectId,
            title: projectMilestones.title,
            status: projectMilestones.status,
            orderIndex: projectMilestones.orderIndex,
            progressPercent: projectMilestones.progressPercent,
            updatedAt: projectMilestones.updatedAt,
          })
          .from(projectMilestones)
          .where(inArray(projectMilestones.projectId, projectIds))
      : [];

  const projectSignals: ProjectSignal[] = projectRows.map((project) => {
    const milestones = milestoneRows.filter((row) => row.projectId === project.id);
    const members = memberRows.filter((row) => row.projectId === project.id);

    return {
      id: project.id,
      title: project.title,
      status: project.status,
      milestoneCount: milestones.length,
      completedMilestoneCount: milestones.filter(
        (row) => row.status === 'COMPLETE' || row.status === 'VERIFIED',
      ).length,
      technologyCount: project.technologies.length,
      // The same function the project page uses. One definition of progress, platform-wide.
      progressPercent: weightedProgress(
        milestones.map((milestone) => ({
          id: milestone.projectId,
          title: milestone.title,
          status: milestone.status as never,
          orderIndex: milestone.orderIndex,
          progressPercent: milestone.progressPercent,
          dueOn: null,
          updatedAt: milestone.updatedAt,
        })),
      ),
      lastActivityAt: project.lastActivityAt,
      startedAt: toDate(project.startedOn) ?? project.createdAt,
      completedAt: toDate(project.completedOn),
      memberCount: Math.max(members.length, 1),
      hasMaintainerRole: members.some(
        (member) => member.memberRole === 'MAINTAINER' || member.memberRole === 'OWNER',
      ),
      verificationStatus: project.verificationStatus,
    };
  });

  const verifiedEvidence = evidenceRows.filter((row) => isThirdParty(row.verificationStatus)).length;

  return {
    userId,
    now,
    projects: projectSignals,
    learningActivities: learningRows.map((row) => ({
      id: row.id,
      activityType: row.activityType,
      completed: row.completed,
      hoursLogged: row.hoursLogged,
      progressPercent: row.progressPercent,
      completedAt: toDate(row.completedOn),
      startedAt: toDate(row.startedOn),
    })),
    assessments: assessmentRows.map((row) => ({
      id: row.id,
      assessmentType: row.assessmentType,
      // `null` rather than an assumed denominator: a score of 80 out of an unstated total
      // is not 80%.
      scorePercent:
        row.score !== null && row.maxScore !== null && row.maxScore > 0
          ? Math.min(100, Math.round((row.score / row.maxScore) * 100))
          : null,
      passed: row.passed,
      takenAt: row.takenAt,
      // Self-administered is the default assumption, which is the conservative direction.
      externallyAdministered: row.administeredBy !== null && row.administeredBy !== userId,
    })),
    experiences: experienceRows.map((row) => ({
      id: row.id,
      experienceType: row.experienceType,
      durationMonths: durationMonths(toDate(row.startDate), toDate(row.endDate), now),
      verificationStatus: row.verificationStatus,
    })),
    education: educationRows.map((row) => ({
      id: row.id,
      gradeRatio:
        row.gradeValue !== null && row.gradeScale !== null && row.gradeScale > 0
          ? Number(row.gradeValue) / row.gradeScale
          : null,
      verificationStatus: row.verificationStatus,
    })),
    skills: skillRows,
    goals: goalRows,
    evidenceCount: evidenceRows.length,
    verifiedEvidenceCount: verifiedEvidence,
  };
}

function toDate(value: string | Date | null): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

function durationMonths(from: Date | null, to: Date | null, now: Date): number | null {
  if (!from) return null;
  // An ongoing role is measured to today, not to null.
  const end = to ?? now;
  return Math.max(0, Math.round((end.getTime() - from.getTime()) / (30.44 * 86_400_000)));
}

function isThirdParty(status: string): boolean {
  return (
    status === 'DOCUMENT_VERIFIED' ||
    status === 'SOURCE_VERIFIED' ||
    status === 'MENTOR_VERIFIED' ||
    status === 'ORGANIZATION_VERIFIED'
  );
}

/**
 * A stable hash of the measured signals.
 *
 * Used as an idempotence key: identical inputs must not produce a second assessment. The
 * hash covers the *measured* values rather than row ids, so re-saving an unchanged profile
 * does not look like new evidence.
 */
export function snapshotHash(input: EngineInput): string {
  const payload = {
    projects: input.projects
      .map((project) => [project.status, project.milestoneCount, project.completedMilestoneCount, project.progressPercent, project.memberCount])
      .sort(),
    learning: input.learningActivities
      .map((row) => [row.activityType, row.completed, row.hoursLogged, row.progressPercent])
      .sort(),
    assessments: input.assessments
      .map((row) => [row.assessmentType, row.scorePercent, row.passed, row.externallyAdministered])
      .sort(),
    experiences: input.experiences
      .map((row) => [row.experienceType, row.durationMonths, row.verificationStatus])
      .sort(),
    education: input.education
      .map((row) => [row.gradeRatio, row.verificationStatus])
      .sort(),
    skills: input.skills
      .map((row) => [row.category, row.level, row.yearsExperience, row.verificationStatus])
      .sort(),
    goals: input.goals
      .map((row) => [row.horizon, row.progressPercent, row.status])
      .sort(),
    evidence: [input.evidenceCount, input.verifiedEvidenceCount],
  };

  return createHash('sha256').update(stableStringify(payload)).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}
