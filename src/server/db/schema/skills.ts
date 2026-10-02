import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { skillCategoryEnum, verificationStatusEnum } from './enums';
import { users } from './identity';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/* -------------------------------------------------------------------------- */
/* skills taxonomy                                                             */
/* -------------------------------------------------------------------------- */

/**
 * A global, shared skill taxonomy rather than free-text tags per user.
 *
 * This is what makes cross-user intelligence possible: potential analysis,
 * opportunity matching and search all need to join "user X has skill Y", and a
 * normalised taxonomy turns that into a real index-backed join instead of a
 * text search over JSON.
 */
export const skills = pgTable(
  'skills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: varchar('slug', { length: 80 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    category: skillCategoryEnum('category').notNull().default('TECHNICAL'),
    description: text('description'),
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Adjacent skills power "what should I learn next" recommendations. */
    relatedSlugs: text('related_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Parent category for UI grouping, e.g. `programming`, `data`. */
    domain: varchar('domain', { length: 80 }),
    /** Popularity signal used to break ties in recommendations. Deterministic. */
    usageCount: integer('usage_count').notNull().default(0),
    isApproved: boolean('is_approved').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('skills_slug_uq').on(table.slug),
    index('skills_category_idx').on(table.category),
    index('skills_domain_idx').on(table.domain),
    index('skills_usage_idx').on(table.usageCount),
    check('skills_slug_format', sql`${table.slug} ~ '^[a-z0-9][a-z0-9+#._-]{0,79}$'`),
  ],
);

/* -------------------------------------------------------------------------- */
/* user skills                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A user's relationship to a skill.
 *
 * `level` is SELF-DECLARED (1..5). It is never silently upgraded by AI.
 * `evidenceProjectCount` / `evidenceAssessmentCount` are derived from real rows
 * and stored so dashboards do not need a correlated aggregate on every read;
 * they are recomputed by `recomputeUserSkillEvidence()` whenever the underlying
 * evidence changes, so they can never drift into fiction.
 */
export const userSkills = pgTable(
  'user_skills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),

    level: integer('level').notNull().default(1),
    yearsExperience: integer('years_experience').notNull().default(0),
    /** Self-declared context: "used at work", "learning now". */
    context: varchar('context', { length: 32 }).notNull().default('LEARNING'),
    note: text('note'),
    isFeatured: boolean('is_featured').notNull().default(false),

    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    /** Highest verification level that has *not* been revoked. Denormalised from
     *  `verification_records` for read performance; authoritative ledger remains
     *  the records table. */
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),

    evidenceProjectCount: integer('evidence_project_count').notNull().default(0),
    evidenceAssessmentCount: integer('evidence_assessment_count').notNull().default(0),
    evidenceCertificationCount: integer('evidence_certification_count').notNull().default(0),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),

    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('user_skills_user_skill_uq').on(table.userId, table.skillId),
    index('user_skills_user_level_idx').on(table.userId, table.level),
    index('user_skills_skill_idx').on(table.skillId),
    index('user_skills_verified_idx').on(table.verificationStatus),
    check('user_skills_level_range', sql`${table.level} between 1 and 5`),
    check('user_skills_years_range', sql`${table.yearsExperience} between 0 and 80`),
    check(
      'user_skills_evidence_non_negative',
      sql`${table.evidenceProjectCount} >= 0 and ${table.evidenceAssessmentCount} >= 0 and ${table.evidenceCertificationCount} >= 0`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* project skills                                                              */
/* -------------------------------------------------------------------------- */

export const projectSkills = pgTable(
  'project_skills',
  {
    projectId: uuid('project_id').notNull(),
    skillId: uuid('skill_id').notNull(),
    /** How central the skill is to this project, as stated by a member. */
    proficiencyClaim: varchar('proficiency_claim', { length: 32 }).notNull().default('USED'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.skillId] }),
    index('project_skills_skill_idx').on(table.skillId),
  ],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const skillsRelations = relations(skills, ({ many }) => ({
  userSkills: many(userSkills),
  projectSkills: many(projectSkills),
}));

export const userSkillsRelations = relations(userSkills, ({ one }) => ({
  user: one(users, { fields: [userSkills.userId], references: [users.id] }),
  skill: one(skills, { fields: [userSkills.skillId], references: [skills.id] }),
}));

export const projectSkillsRelations = relations(projectSkills, ({ one }) => ({
  skill: one(skills, { fields: [projectSkills.skillId], references: [skills.id] }),
}));

export type SkillRow = typeof skills.$inferSelect;
export type UserSkillRow = typeof userSkills.$inferSelect;