import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  achievementTypeEnum,
  assessmentTypeEnum,
  experienceTypeEnum,
  goalHorizonEnum,
  learningActivityTypeEnum,
  verificationStatusEnum,
} from './enums';
import { documents } from './documents';
import { users } from './identity';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/* -------------------------------------------------------------------------- */
/* education                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Academic record. `gradeValue`/`gradeScale` store CGPA-style numbers when the
 * user chooses to share them. They are treated by the Human Potential Engine as
 * ONE weak, non-linear signal — never as a proxy for potential (see ADR-0003 /
 * docs/AI_ARCHITECTURE.md §Signals).
 */
export const education = pgTable(
  'education',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /**
     * Nullable on purpose.
     *
     * It was `notNull()`, which turned out to force a bad choice on the document pipeline:
     * a CV line like "B.Tech in Computer Science, 2019 - 2023" names a degree and dates but
     * no institution, so an accepted proposal could only be stored by inventing a school or
     * by discarding the proposal. Both are worse than an empty field the user fills in, and
     * the second one silently loses real data.
     */
    institution: varchar('institution', { length: 200 }),
    degree: varchar('degree', { length: 120 }),
    fieldOfStudy: varchar('field_of_study', { length: 160 }),
    startDate: date('start_date'),
    endDate: date('end_date'),
    /**
     * Academic grade. `numeric`, not `integer`, because the most common grading scale
     * in the world is a CGPA with decimals (8.4/10) — an integer column would make the
     * single most-reported academic value unstorable. Held as a ratio against
     * `grade_scale` and treated downstream as one weak, saturating signal.
     */
    gradeValue: numeric('grade_value', { precision: 6, scale: 2 }),
    gradeScale: integer('grade_scale'),
    description: text('description'),
    /** Link to an uploaded marksheet — drives DOCUMENT_VERIFIED status. */
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('education_user_idx').on(table.userId, table.endDate),
    check('education_grade_pair', sql`(${table.gradeValue} is null and ${table.gradeScale} is null) or (${table.gradeValue} is not null and ${table.gradeScale} is not null and ${table.gradeScale} > 0)`),
    check('education_grade_value_positive', sql`${table.gradeValue} is null or ${table.gradeValue} >= 0`),
    check('education_date_order', sql`${table.endDate} is null or ${table.startDate} is null or ${table.endDate} >= ${table.startDate}`),
  ],
);

/* -------------------------------------------------------------------------- */
/* experiences                                                                 */
/* -------------------------------------------------------------------------- */

export const experiences = pgTable(
  'experiences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Nullable for the same reason as `education.institution`: a CV line can name a role
     *  and dates without naming who employed you, and guessing is worse than leaving it. */
    organizationName: varchar('organization_name', { length: 200 }),
    title: varchar('title', { length: 160 }).notNull(),
    experienceType: experienceTypeEnum('experience_type').notNull().default('WORK'),
    location: varchar('location', { length: 160 }),
    startDate: date('start_date'),
    endDate: date('end_date'),
    isCurrent: boolean('is_current').notNull().default(false),
    description: text('description'),
    responsibilities: text('responsibilities'),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('experiences_user_idx').on(table.userId, table.startDate),
    check('experiences_date_order', sql`${table.endDate} is null or ${table.startDate} is null or ${table.endDate} >= ${table.startDate}`),
    check(
      'experiences_current_no_end',
      sql`${table.isCurrent} = false or ${table.endDate} is null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* achievements                                                                */
/* -------------------------------------------------------------------------- */

export const achievements = pgTable(
  'achievements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    achievementType: achievementTypeEnum('achievement_type').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    issuer: varchar('issuer', { length: 200 }),
    achievedOn: date('achieved_on'),
    description: text('description'),
    /** 0..100 relative standing inside the issuing competition/award, when published. */
    percentile: integer('percentile'),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('achievements_user_idx').on(table.userId, table.achievedOn),
    index('achievements_type_idx').on(table.achievementType),
    check('achievements_percentile_range', sql`${table.percentile} is null or ${table.percentile} between 0 and 100`),
  ],
);

/* -------------------------------------------------------------------------- */
/* goals                                                                       */
/* -------------------------------------------------------------------------- */

export const goals = pgTable(
  'goals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    horizon: goalHorizonEnum('horizon').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    /** Skills the user says they need — the engine may only recommend, never override. */
    targetSkillSlugs: text('target_skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    targetDate: date('target_date'),
    progressPercent: integer('progress_percent').notNull().default(0),
    status: varchar('status', { length: 24 }).notNull().default('ACTIVE'),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('goals_user_idx').on(table.userId, table.horizon),
    check('goals_progress_range', sql`${table.progressPercent} between 0 and 100`),
  ],
);

/* -------------------------------------------------------------------------- */
/* certifications                                                             */
/* -------------------------------------------------------------------------- */

export const certifications = pgTable(
  'certifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 200 }).notNull(),
    issuer: varchar('issuer', { length: 200 }).notNull(),
    issuedOn: date('issued_on'),
    expiresOn: date('expires_on'),
    credentialId: varchar('credential_id', { length: 120 }),
    credentialUrl: text('credential_url'),
    /** Links a certification to the skills it substantiates. */
    skillSlugs: text('skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('certifications_user_idx').on(table.userId, table.issuedOn),
    check('certifications_date_order', sql`${table.expiresOn} is null or ${table.issuedOn} is null or ${table.expiresOn} >= ${table.issuedOn}`),
  ],
);

/* -------------------------------------------------------------------------- */
/* learning activities                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Learning is *logged*, never inferred. `hoursLogged` is user-supplied (or from a
 * provider webhook) and is the only source for velocity maths — the engine never
 * invents study time.
 */
export const learningActivities = pgTable(
  'learning_activities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    activityType: learningActivityTypeEnum('activity_type').notNull(),
    title: varchar('title', { length: 240 }).notNull(),
    provider: varchar('provider', { length: 160 }),
    url: text('url'),
    skillSlugs: text('skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    startedOn: date('started_on'),
    completedOn: date('completed_on'),
    hoursLogged: integer('hours_logged').notNull().default(0),
    /** Free-form progress marker 0..100 supplied by the learner. */
    progressPercent: integer('progress_percent').notNull().default(0),
    completed: boolean('completed').notNull().default(false),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('learning_user_idx').on(table.userId, table.activityType),
    index('learning_started_idx').on(table.userId, table.startedOn),
    check('learning_hours_non_negative', sql`${table.hoursLogged} >= 0`),
    check('learning_hours_upper_bound', sql`${table.hoursLogged} <= 20000`),
    check('learning_progress_range', sql`${table.progressPercent} between 0 and 100`),
    check('learning_date_order', sql`${table.completedOn} is null or ${table.startedOn} is null or ${table.completedOn} >= ${table.startedOn}`),
  ],
);

/* -------------------------------------------------------------------------- */
/* assessments                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Assessments are the strongest *objective* evidence INVESTIO supports:
 * a score produced by a real task, optionally reviewed by a mentor.
 */
export const assessments = pgTable(
  'assessments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assessmentType: assessmentTypeEnum('assessment_type').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    skillSlug: varchar('skill_slug', { length: 80 }),
    /** 0..100, produced by whoever administered the assessment. */
    score: integer('score'),
    maxScore: integer('max_score'),
    passed: boolean('passed'),
    administeredBy: uuid('administered_by').references(() => users.id, { onDelete: 'set null' }),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull().defaultNow(),
    notes: text('notes'),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('assessments_user_idx').on(table.userId, table.takenAt),
    index('assessments_skill_idx').on(table.skillSlug),
    check('assessments_score_range', sql`${table.score} is null or ${table.score} between 0 and 100`),
    check('assessments_max_score_positive', sql`${table.maxScore} is null or ${table.maxScore} > 0`),
  ],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const educationRelations = relations(education, ({ one }) => ({
  user: one(users, { fields: [education.userId], references: [users.id] }),
}));

export const experiencesRelations = relations(experiences, ({ one }) => ({
  user: one(users, { fields: [experiences.userId], references: [users.id] }),
}));

export const achievementsRelations = relations(achievements, ({ one }) => ({
  user: one(users, { fields: [achievements.userId], references: [users.id] }),
}));

export const goalsRelations = relations(goals, ({ one }) => ({
  user: one(users, { fields: [goals.userId], references: [users.id] }),
}));

export const certificationsRelations = relations(certifications, ({ one }) => ({
  user: one(users, { fields: [certifications.userId], references: [users.id] }),
}));

export const learningActivitiesRelations = relations(learningActivities, ({ one }) => ({
  user: one(users, { fields: [learningActivities.userId], references: [users.id] }),
}));

export const assessmentsRelations = relations(assessments, ({ one }) => ({
  user: one(users, { fields: [assessments.userId], references: [users.id] }),
}));