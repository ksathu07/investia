import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  aiInsightKindEnum,
  aiRunStatusEnum,
  confidenceEnum,
  potentialDimensionEnum,
} from './enums';
import { users } from './identity';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/** One recognised evidence pattern (multi-label, never a ranking). */
export interface TalentPatternMatch {
  pattern: TalentPattern;
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  matchedEvidence: { ref: string; label: string }[];
  counterEvidence: string[];
  reasoning: string;
}

export type TalentPattern =
  | 'HIGH_EXECUTION_HIGH_VELOCITY'
  | 'DEEP_SPECIALIST'
  | 'DOMINANT_TECHNICAL'
  | 'LEADERSHIP_BUILDER'
  | 'RESILIENT_REBUILDER'
  | 'EMERGING_CROSS_DISCIPLINARY'
  | 'EARLY_STAGE_PROMISING'
  | 'STEADY_CONSISTENT'
  | 'INSUFFICIENT_EVIDENCE';

export type PotentialDimension =
  | 'technical_capability'
  | 'problem_solving'
  | 'project_execution'
  | 'consistency'
  | 'learning_velocity'
  | 'curiosity'
  | 'leadership'
  | 'communication'
  | 'adaptability'
  | 'project_complexity'
  | 'initiative'
  | 'collaboration'
  | 'improvement_over_time';

/* -------------------------------------------------------------------------- */
/* ai_twins — versioned, evidence-grounded snapshot                           */
/* -------------------------------------------------------------------------- */

/**
 * The AI Twin is NOT a personality clone and NOT a live mutable object.
 * It is an immutable, versioned snapshot of structured knowledge built from the
 * user's own data + the evidence store.
 *
 * Why versioned:
 *  - "How has my profile changed?" becomes a diff between two snapshots.
 *  - Any insight can be traced back to the exact twin version that produced it.
 *  - Regeneration is idempotent: same inputs ⇒ same `contextHash` ⇒ reuse.
 *
 * `structuredState` holds the *machine* part of the twin (deterministically
 * derived). Narrative text lives in `ai_insights` so it can be re-generated with
 * a different model without losing the structured facts.
 */
export const aiTwins = pgTable(
  'ai_twins',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    version: integer('version').notNull(),
    /** Hash of the inputs that produced this twin → idempotent rebuilds. */
    contextHash: varchar('context_hash', { length: 64 }).notNull(),

    headline: varchar('headline', { length: 240 }),
    summary: text('summary'),

    /**
     * Deterministic, machine-derived twin state. Shape is validated by
     * `aiTwinStateSchema` (src/server/modules/ai-twin/schemas.ts) so a bad payload
     * can never be persisted.
     */
    structuredState: jsonb('structured_state').$type<Record<string, unknown>>().notNull(),

    /** Counts that make coverage and confidence visible without opening the payload. */
    evidenceCount: integer('evidence_count').notNull().default(0),
    verifiedEvidenceCount: integer('verified_evidence_count').notNull().default(0),
    dataCompleteness: integer('data_completeness').notNull().default(0),
    confidence: confidenceEnum('confidence').notNull().default('LOW'),

    provider: varchar('provider', { length: 32 }),
    model: varchar('model', { length: 64 }),
    degraded: boolean('degraded').notNull().default(false),

    generatedAt: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('ai_twins_user_version_uq').on(table.userId, table.version),
    index('ai_twins_user_current_idx').on(table.userId, table.generatedAt),
    uniqueIndex('ai_twins_one_current_uq')
      .on(table.userId)
      .where(sql`${table.supersededAt} is null`),
    index('ai_twins_context_hash_idx').on(table.contextHash),
    check('ai_twins_version_positive', sql`${table.version} > 0`),
    check(
      'ai_twins_completeness_range',
      sql`${table.dataCompleteness} between 0 and 100`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* ai_insights — evidence-grounded claims                                      */
/* -------------------------------------------------------------------------- */

/**
 * Every row is a claim with confidence, evidence, uncertainty, explanation and
 * limitations. The `evidenceRefs` column stores the *resolved* evidence ids: the
 * AI returns candidate refs, the grounding check filters them, and anything
 * unresolved is dropped before insert. `grounding` records what was stripped so
 * the behaviour is auditable rather than silent.
 */
export const aiInsights = pgTable(
  'ai_insights',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    twinId: uuid('twin_id').references(() => aiTwins.id, { onDelete: 'set null' }),

    insightKind: aiInsightKindEnum('insight_kind').notNull(),
    dimension: potentialDimensionEnum('dimension'),

    claim: text('claim').notNull(),
    /** 0..100 on the named dimension only. Never a probability of an outcome. */
    score: integer('score'),
    confidence: confidenceEnum('confidence').notNull().default('LOW'),
    evidenceRefs: uuid('evidence_refs').array().notNull().default(sql`'{}'::uuid[]`),
    uncertainty: text('uncertainty').notNull(),
    explanation: text('explanation').notNull(),
    limitations: text('limitations')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    nextActions: jsonb('next_actions')
      .$type<{ title: string; rationale: string; effortHours?: number }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    /** Audit of the grounding pass: what the model claimed vs what survived. */
    grounding: jsonb('grounding').$type<{
      refsProposed: number;
      refsResolved: string[];
      refsDropped: string[];
      claimsRejected: number;
    }>(),

    provider: varchar('provider', { length: 32 }),
    model: varchar('model', { length: 64 }),
    promptVersion: varchar('prompt_version', { length: 24 }),
    isAdvisory: boolean('is_advisory').notNull().default(true),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('ai_insights_user_kind_idx').on(table.userId, table.insightKind, table.createdAt),
    index('ai_insights_twin_idx').on(table.twinId),
    check('ai_insights_score_range', sql`${table.score} is null or ${table.score} between 0 and 100`),
  ],
);

/* -------------------------------------------------------------------------- */
/* potential_assessments — the transparency payload                           */
/* -------------------------------------------------------------------------- */

/**
 * The Human Potential Engine writes the *whole* reasoning here, including the
 * per-dimension formula. Nothing is a black box: the UI can always render
 * "why this score" from persisted data alone, without re-running the engine.
 */
export const potentialAssessments = pgTable(
  'potential_assessments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    twinId: uuid('twin_id').references(() => aiTwins.id, { onDelete: 'set null' }),

    /** Engine + weights version. Bump when the maths changes. */
    engineVersion: varchar('engine_version', { length: 24 }).notNull(),
    /** Hash of the inputs, so identical data ⇒ identical assessment (auditable). */
    evidenceSnapshotHash: varchar('evidence_snapshot_hash', { length: 64 }).notNull(),

    overallConfidence: confidenceEnum('overall_confidence').notNull().default('LOW'),
    dataCompleteness: integer('data_completeness').notNull().default(0),
    /**
     * Patterns are multi-label, not a ranking: a person can be both
     * `DEEP_SPECIALIST` and `EMERGING_CROSS_DISCIPLINARY`.
     */
    patterns: jsonb('patterns')
      .$type<TalentPatternMatch[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    trajectory: jsonb('trajectory')
      .$type<{
        direction: 'IMPROVING' | 'STABLE' | 'DECLINING' | 'INSUFFICIENT_DATA';
        windowMonths: number;
        dimensionDeltas: { dimension: string; delta: number }[];
        explanation: string;
      }>()
      .notNull()
      .default(sql`'{}'::jsonb`),

    strengths: text('strengths')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    developmentGaps: text('development_gaps')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    recommendedNextActions: jsonb('recommended_next_actions')
      .$type<{ title: string; rationale: string; effortHours?: number; dimension?: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    /**
     * There is deliberately NO single composite "potential score" column and no
     * predicted-outcome column. A verified test asserts these never appear.
     */
    isAdvisory: boolean('is_advisory').notNull().default(true),
    provider: varchar('provider', { length: 32 }),
    model: varchar('model', { length: 64 }),
    degraded: boolean('degraded').notNull().default(false),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
    isDemo: boolean('is_demo').notNull().default(false),

    ...timestamps,
  },
  (table) => [
    index('potential_assessments_user_idx').on(table.userId, table.computedAt),
    index('potential_assessments_snapshot_idx').on(table.userId, table.evidenceSnapshotHash),
    check(
      'potential_assessments_completeness_range',
      sql`${table.dataCompleteness} between 0 and 100`,
    ),
  ],
);

export const potentialDimensionScores = pgTable(
  'potential_dimension_scores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assessmentId: uuid('assessment_id')
      .notNull()
      .references(() => potentialAssessments.id, { onDelete: 'cascade' }),
    dimension: potentialDimensionEnum('dimension').notNull(),
    /**
     * 0..100 evidence-weighted score for THIS dimension only.
     *
     * Nullable on purpose, and this is load-bearing: a dimension with nothing measurable
     * has *no* score, and coercing that to `0` would report "this person has no leadership"
     * when the truth is "leadership was never assessed". `reasoning` and `evidence_count`
     * say which case applies. The `between 0 and 100` check still holds — it is satisfied
     * by a null row.
     */
    score: integer('score'),
    confidence: confidenceEnum('confidence').notNull().default('LOW'),
    evidenceCount: integer('evidence_count').notNull().default(0),
    /** Exact contribution of every input: full transparency, persisted. */
    formula: jsonb('formula')
      .$type<{ input: string; rawValue: number | string | null; weight: number; contribution: number }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    reasoning: text('reasoning').notNull(),
    limitations: text('limitations')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('potential_dimension_assessment_uq').on(table.assessmentId, table.dimension),
    index('potential_dimension_dimension_idx').on(table.dimension),
    check('potential_dimension_score_range', sql`${table.score} between 0 and 100`),
  ],
);

/* -------------------------------------------------------------------------- */
/* ai_runs — telemetry ledger                                                   */
/* -------------------------------------------------------------------------- */

export const aiRuns = pgTable(
  'ai_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    requestId: varchar('request_id', { length: 64 }),

    provider: varchar('provider', { length: 32 }).notNull(),
    model: varchar('model', { length: 64 }).notNull(),
    /** Logical task, e.g. `ai_twin.summary`; see the prompt registry. */
    promptKey: varchar('prompt_key', { length: 64 }).notNull(),
    promptVersion: varchar('prompt_version', { length: 24 }).notNull(),

    status: aiRunStatusEnum('status').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6 }),
    attempts: integer('attempts').notNull().default(1),
    errorCode: varchar('error_code', { length: 64 }),
    /** Truncated, redacted failure context. Never raw prompts or personal data. */
    errorMessage: text('error_message'),

    /** Number of evidence refs the model proposed vs. that survived grounding. */
    refsProposed: integer('refs_proposed').notNull().default(0),
    refsResolved: integer('refs_resolved').notNull().default(0),
    claimsRejected: integer('claims_rejected').notNull().default(0),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('ai_runs_user_idx').on(table.userId, table.createdAt),
    index('ai_runs_prompt_idx').on(table.promptKey, table.createdAt),
    index('ai_runs_status_idx').on(table.status, table.createdAt),
    index('ai_runs_created_idx').on(table.createdAt),
    index('ai_runs_cost_idx').on(table.createdAt),
  ],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const aiTwinsRelations = relations(aiTwins, ({ one, many }) => ({
  user: one(users, { fields: [aiTwins.userId], references: [users.id] }),
  insights: many(aiInsights),
  assessments: many(potentialAssessments),
}));

export const aiInsightsRelations = relations(aiInsights, ({ one }) => ({
  user: one(users, { fields: [aiInsights.userId], references: [users.id] }),
  twin: one(aiTwins, { fields: [aiInsights.twinId], references: [aiTwins.id] }),
}));

export const potentialAssessmentsRelations = relations(potentialAssessments, ({ one, many }) => ({
  user: one(users, { fields: [potentialAssessments.userId], references: [users.id] }),
  twin: one(aiTwins, { fields: [potentialAssessments.twinId], references: [aiTwins.id] }),
  dimensions: many(potentialDimensionScores),
}));

export const potentialDimensionScoresRelations = relations(potentialDimensionScores, ({ one }) => ({
  assessment: one(potentialAssessments, {
    fields: [potentialDimensionScores.assessmentId],
    references: [potentialAssessments.id],
  }),
}));

export type AiTwinRow = typeof aiTwins.$inferSelect;
export type AiInsightRow = typeof aiInsights.$inferSelect;
export type PotentialAssessmentRow = typeof potentialAssessments.$inferSelect;
export type PotentialDimensionScoreRow = typeof potentialDimensionScores.$inferSelect;
export type AiRunRow = typeof aiRuns.$inferSelect;