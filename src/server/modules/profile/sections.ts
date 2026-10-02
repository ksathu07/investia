import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { achievements, education, experiences, goals } from '../../db/schema/profile-content';
import { AppError } from '../../lib/errors';
import type { Capability } from '../../auth/capabilities';
import {
  createAchievementSchema,
  createEducationSchema,
  createExperienceSchema,
  createGoalSchema,
  toDateColumn,
  updateAchievementSchema,
  updateEducationSchema,
  updateExperienceSchema,
  updateGoalSchema,
} from './schemas';
import {
  deleteAchievement,
  deleteEducation,
  deleteExperience,
  deleteGoal,
  getAchievement,
  getEducation,
  getExperience,
  getGoal,
  listAchievements,
  listEducation,
  listExperiences,
  listGoals,
  recomputeProfileCompletion,
} from './service';
import { buildSectionRoutes } from './section-routes';

/**
 * Profile section wiring.
 *
 * Each section supplies its own database work, and the shared factory supplies
 * validation, authorization, response shaping and the derived-completion recompute.
 * Keeping the two apart means a new profile section is one small entry here plus two
 * three-line route files.
 */

const SELF: Capability = 'profile:write:self';
const afterMutation = async (db: Db, userId: string): Promise<void> => {
  await recomputeProfileCompletion(db, userId);
};

/* -------------------------------------------------------------------------- */
/* Education                                                                   */
/* -------------------------------------------------------------------------- */

export const educationHandlers = buildSectionRoutes({
  operation: 'education',
  capability: SELF,
  createSchema: createEducationSchema,
  updateSchema: updateEducationSchema,
  afterMutation,
  list: listEducation,
  get: getEducation,
  remove: deleteEducation,
  create: async (db, userId, input) => {
    const [row] = await db
      .insert(education)
      .values({
        userId,
        institution: input.institution,
        degree: input.degree ?? null,
        fieldOfStudy: input.fieldOfStudy ?? null,
        startDate: toDateColumn(input.startDate),
        endDate: toDateColumn(input.endDate),
        gradeValue: input.gradeValue === null || input.gradeValue === undefined ? null : String(input.gradeValue),
        gradeScale: input.gradeScale ?? null,
        description: input.description ?? null,
        // A user claim starts self-reported. Only the verification workflow raises it.
        verificationStatus: 'SELF_REPORTED',
      })
      .returning();
    if (!row) throw AppError.internal('Failed to create education record');
    return row;
  },
  update: async (db, userId, id, input) => {
    const [row] = await db
      .update(education)
      .set({
        ...(input.institution !== undefined ? { institution: input.institution } : {}),
        ...(input.degree !== undefined ? { degree: input.degree } : {}),
        ...(input.fieldOfStudy !== undefined ? { fieldOfStudy: input.fieldOfStudy } : {}),
        ...(input.startDate !== undefined ? { startDate: toDateColumn(input.startDate) } : {}),
        ...(input.endDate !== undefined ? { endDate: toDateColumn(input.endDate) } : {}),
        ...(input.gradeValue !== undefined
            ? { gradeValue: input.gradeValue === null ? null : String(input.gradeValue) }
            : {}),
        ...(input.gradeScale !== undefined ? { gradeScale: input.gradeScale } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(education.id, id), eq(education.userId, userId)))
      .returning();
    if (!row) throw AppError.notFound('Education record');
    return row;
  },
});

/* -------------------------------------------------------------------------- */
/* Experience                                                                  */
/* -------------------------------------------------------------------------- */

export const experienceHandlers = buildSectionRoutes({
  operation: 'experience',
  capability: SELF,
  createSchema: createExperienceSchema,
  updateSchema: updateExperienceSchema,
  afterMutation,
  list: listExperiences,
  get: getExperience,
  remove: deleteExperience,
  create: async (db, userId, input) => {
    const [row] = await db
      .insert(experiences)
      .values({
        userId,
        organizationName: input.organizationName,
        title: input.title,
        experienceType: input.experienceType,
        location: input.location ?? null,
        startDate: toDateColumn(input.startDate),
        endDate: input.isCurrent ? null : toDateColumn(input.endDate),
        isCurrent: input.isCurrent,
        description: input.description ?? null,
        responsibilities: input.responsibilities ?? null,
        verificationStatus: 'SELF_REPORTED',
      })
      .returning();
    if (!row) throw AppError.internal('Failed to create experience');
    return row;
  },
  update: async (db, userId, id, input) => {
    // A current role must not retain an end date, so clearing one clears the other.
    const isCurrent = input.isCurrent;
    const [row] = await db
      .update(experiences)
      .set({
        ...(input.organizationName !== undefined ? { organizationName: input.organizationName } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.experienceType !== undefined ? { experienceType: input.experienceType } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.startDate !== undefined ? { startDate: toDateColumn(input.startDate) } : {}),
        ...(input.endDate !== undefined ? { endDate: toDateColumn(input.endDate) } : {}),
        ...(isCurrent !== undefined ? { isCurrent, ...(isCurrent ? { endDate: null } : {}) } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.responsibilities !== undefined ? { responsibilities: input.responsibilities } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(experiences.id, id), eq(experiences.userId, userId)))
      .returning();
    if (!row) throw AppError.notFound('Experience');
    return row;
  },
});

/* -------------------------------------------------------------------------- */
/* Achievements                                                                */
/* -------------------------------------------------------------------------- */

export const achievementHandlers = buildSectionRoutes({
  operation: 'achievement',
  capability: SELF,
  createSchema: createAchievementSchema,
  updateSchema: updateAchievementSchema,
  afterMutation,
  list: listAchievements,
  get: getAchievement,
  remove: deleteAchievement,
  create: async (db, userId, input) => {
    const [row] = await db
      .insert(achievements)
      .values({
        userId,
        achievementType: input.achievementType,
        title: input.title,
        issuer: input.issuer ?? null,
        achievedOn: toDateColumn(input.achievedOn),
        description: input.description ?? null,
        percentile: input.percentile ?? null,
        verificationStatus: 'SELF_REPORTED',
      })
      .returning();
    if (!row) throw AppError.internal('Failed to create achievement');
    return row;
  },
  update: async (db, userId, id, input) => {
    const [row] = await db
      .update(achievements)
      .set({
        ...(input.achievementType !== undefined ? { achievementType: input.achievementType } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.issuer !== undefined ? { issuer: input.issuer } : {}),
        ...(input.achievedOn !== undefined ? { achievedOn: toDateColumn(input.achievedOn) } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.percentile !== undefined ? { percentile: input.percentile } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(achievements.id, id), eq(achievements.userId, userId)))
      .returning();
    if (!row) throw AppError.notFound('Achievement');
    return row;
  },
});

/* -------------------------------------------------------------------------- */
/* Goals                                                                       */
/* -------------------------------------------------------------------------- */

export const goalHandlers = buildSectionRoutes({
  operation: 'goal',
  capability: SELF,
  createSchema: createGoalSchema,
  updateSchema: updateGoalSchema,
  afterMutation,
  list: listGoals,
  get: getGoal,
  remove: deleteGoal,
  create: async (db, userId, input) => {
    const [row] = await db
      .insert(goals)
      .values({
        userId,
        horizon: input.horizon,
        title: input.title,
        description: input.description ?? null,
        targetSkillSlugs: input.targetSkillSlugs,
        targetDate: toDateColumn(input.targetDate),
        progressPercent: input.progressPercent,
        status: 'ACTIVE',
      })
      .returning();
    if (!row) throw AppError.internal('Failed to create goal');
    return row;
  },
  update: async (db, userId, id, input) => {
    const [row] = await db
      .update(goals)
      .set({
        ...(input.horizon !== undefined ? { horizon: input.horizon } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.targetSkillSlugs !== undefined ? { targetSkillSlugs: input.targetSkillSlugs } : {}),
        ...(input.targetDate !== undefined ? { targetDate: toDateColumn(input.targetDate) } : {}),
        ...(input.progressPercent !== undefined ? { progressPercent: input.progressPercent } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(goals.id, id), eq(goals.userId, userId)))
      .returning();
    if (!row) throw AppError.notFound('Goal');
    return row;
  },
});