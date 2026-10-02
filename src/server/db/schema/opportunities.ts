import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  confidenceEnum,
  opportunityStatusEnum,
  opportunityTypeEnum,
  verificationStatusEnum,
} from './enums';
import { organizations, users } from './identity';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/* -------------------------------------------------------------------------- */
/* opportunities                                                               */
/* -------------------------------------------------------------------------- */

export const opportunities = pgTable(
  'opportunities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    postedBy: uuid('posted_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),

    title: varchar('title', { length: 200 }).notNull(),
    opportunityType: opportunityTypeEnum('opportunity_type').notNull(),
    status: opportunityStatusEnum('status').notNull().default('DRAFT'),

    summary: text('summary'),
    description: text('description').notNull(),
    responsibilities: text('responsibilities'),

    location: varchar('location', { length: 160 }),
    isRemote: boolean('is_remote').notNull().default(false),
    /** Monetary awards are informational for GRANT/COMPETITION, never a promise. */
    awardAmount: integer('award_amount'),
    awardCurrency: varchar('award_currency', { length: 3 }),
    awardNote: text('award_note'),

    requiredSkillSlugs: text('required_skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    preferredSkillSlugs: text('preferred_skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    requiredDomains: text('required_domains')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    minVerificationLevel: verificationStatusEnum('min_verification_level')
      .notNull()
      .default('UNVERIFIED'),

    applicationUrl: text('application_url'),
    applicationDeadline: timestamp('application_deadline', { withTimezone: true }),
    startsOn: timestamp('starts_on', { withTimezone: true }),
    endsOn: timestamp('ends_on', { withTimezone: true }),
    openingsCount: integer('openings_count').notNull().default(1),

    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    isFeatured: boolean('is_featured').notNull().default(false),
    isDemo: boolean('is_demo').notNull().default(false),

    ...timestamps,
  },
  (table) => [
    index('opportunities_type_status_idx').on(table.opportunityType, table.status),
    index('opportunities_org_idx').on(table.organizationId, table.status),
    index('opportunities_posted_by_idx').on(table.postedBy),
    index('opportunities_deadline_idx').on(table.applicationDeadline),
    index('opportunities_featured_idx').on(table.isFeatured, table.createdAt),
    check('opportunities_openings_positive', sql`${table.openingsCount} > 0`),
    check('opportunities_award_non_negative', sql`${table.awardAmount} is null or ${table.awardAmount} >= 0`),
    check(
      'opportunities_date_order',
      sql`${table.endsOn} is null or ${table.startsOn} is null or ${table.endsOn} >= ${table.startsOn}`,
    ),
  ],
);

/**
 * Explainable match cache.
 *
 * `matchReasons` is the contract from the brief: every recommendation must say
 * WHY it exists. `score` is an explicit, inspectable ranking value computed by
 * `modules/recommendations/matching.ts` — it is never presented as a probability
 * or a prediction of success.
 */
export const opportunityMatches = pgTable(
  'opportunity_matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    score: integer('score').notNull(),
    confidence: confidenceEnum('confidence').notNull().default('LOW'),
    matchReasons: text('match_reasons')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Skill slugs that matched, with the evidence ids that justified them. */
    matchedSkillSlugs: text('matched_skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    evidenceRefs: uuid('evidence_refs').array().notNull().default(sql`'{}'::uuid[]`),
    missingSkillSlugs: text('missing_skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Honest statement of what the match does NOT know. */
    limitations: text('limitations')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),

    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
    engineVersion: varchar('engine_version', { length: 24 }).notNull().default('v1'),
  },
  (table) => [
    uniqueIndex('opportunity_matches_uq').on(table.opportunityId, table.userId),
    index('opportunity_matches_user_score_idx').on(table.userId, table.score),
    index('opportunity_matches_opp_idx').on(table.opportunityId, table.score),
    check('opportunity_matches_score_range', sql`${table.score} between 0 and 100`),
  ],
);

/* -------------------------------------------------------------------------- */
/* talent discovery index                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Materialised discovery read model for talent.
 *
 * Search and "investor browse talent" must filter by skill, verification level
 * and evidence strength across millions of rows. Rather than a JSONB blob that
 * would need GIN gymnastics and still could not sort by evidence, the highest
 * value signal is stored as columns + a GIN index over skill slugs, and refreshed
 * by `recomputeTalentIndex()` whenever a claim or evidence changes.
 */
export const talentIndex = pgTable(
  'talent_index',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),

    headline: varchar('headline', { length: 200 }),
    location: varchar('location', { length: 160 }),
    skillSlugs: text('skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    domains: text('domains')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),

    verifiedSkillCount: integer('verified_skill_count').notNull().default(0),
    totalSkillCount: integer('total_skill_count').notNull().default(0),
    evidenceCount: integer('evidence_count').notNull().default(0),
    verifiedEvidenceCount: integer('verified_evidence_count').notNull().default(0),
    completedProjectCount: integer('completed_project_count').notNull().default(0),
    totalProjectCount: integer('total_project_count').notNull().default(0),
    /** Mean milestone progress across the user's projects — real progress, not a claim. */
    projectProgressPercent: integer('project_progress_percent').notNull().default(0),
    learningHours: integer('learning_hours').notNull().default(0),
    mentorEndorsementCount: integer('mentor_endorsement_count').notNull().default(0),
    profileCompletion: integer('profile_completion').notNull().default(0),

    /**
     * Discovery ordering signal only. Explicitly NOT a potential verdict and NOT
     * a probability; the UI never renders it as "potential score".
     */
    evidenceStrength: integer('evidence_strength').notNull().default(0),

    refreshedAt: timestamp('refreshed_at', { withTimezone: true }).notNull().defaultNow(),
    searchDocument: text('search_document').$type<string | null>(),
    extra: jsonb('extra').$type<Record<string, unknown>>(),
  },
  (table) => [
    index('talent_index_evidence_strength_idx').on(table.evidenceStrength),
    index('talent_index_skills_gin_idx').using('gin', table.skillSlugs),
    index('talent_index_domains_gin_idx').using('gin', table.domains),
    check('talent_index_evidence_strength_range', sql`${table.evidenceStrength} between 0 and 100`),
    check(
      'talent_index_completion_range',
      sql`${table.profileCompletion} between 0 and 100`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const opportunitiesRelations = relations(opportunities, ({ one, many }) => ({
  postedByUser: one(users, { fields: [opportunities.postedBy], references: [users.id] }),
  organization: one(organizations, {
    fields: [opportunities.organizationId],
    references: [organizations.id],
  }),
  matches: many(opportunityMatches),
}));

export const opportunityMatchesRelations = relations(opportunityMatches, ({ one }) => ({
  opportunity: one(opportunities, {
    fields: [opportunityMatches.opportunityId],
    references: [opportunities.id],
  }),
  user: one(users, { fields: [opportunityMatches.userId], references: [users.id] }),
}));

export type OpportunityRow = typeof opportunities.$inferSelect;
export type OpportunityMatchRow = typeof opportunityMatches.$inferSelect;
export type TalentIndexRow = typeof talentIndex.$inferSelect;