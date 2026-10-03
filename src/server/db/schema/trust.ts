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
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  evidenceSourceTypeEnum,
  evidenceSubjectTypeEnum,
  reportStatusEnum,
  reportTargetTypeEnum,
  verificationDecisionEnum,
  verificationMethodEnum,
  verificationStatusEnum,
} from './enums';
import { users } from './identity';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/* -------------------------------------------------------------------------- */
/* evidence                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The evidence store — the foundation of every INVESTIO claim.
 *
 * Design notes:
 *  - `subjectType` + `subjectId` is polymorphic on purpose: one evidence table
 *    means the AI grounding check, the trust ladder and the admin review queue
 *    have a single query shape regardless of what is being evidenced.
 *  - Evidence is never deleted when a claim is edited. It is retained and the
 *    claim's pointer is cleared, so a dispute can always reconstruct history.
 *  - `capturedAt` is what the Potential Engine uses for recency weighting; the
 *    AI layer is never allowed to guess it.
 */
export const evidence = pgTable(
  'evidence',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    subjectType: evidenceSubjectTypeEnum('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),

    sourceType: evidenceSourceTypeEnum('source_type').notNull().default('USER_INPUT'),
    sourceRef: text('source_ref'),
    /** URL of the artefact (repository, live demo, certificate PDF). */
    artifactUrl: text('artifact_url'),
    documentId: uuid('document_id'),

    /** Human-readable statement of what this evidence proves. Shown in the UI. */
    title: varchar('title', { length: 200 }).notNull(),
    detail: text('detail'),
    /** Verbatim excerpt / measurement backing the claim. */
    excerpt: text('excerpt'),
    metricKey: varchar('metric_key', { length: 64 }),
    metricValue: varchar('metric_value', { length: 64 }),

    /** 0..100 machine-observed strength, when a deterministic check produced one. */
    strength: integer('strength'),
    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    /** Anchors the trust ladder without hiding the append-only ledger. */
    isCurrent: boolean('is_current').notNull().default(true),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),

    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('evidence_subject_idx').on(table.subjectType, table.subjectId),
    index('evidence_user_idx').on(table.userId, table.capturedAt),
    index('evidence_status_idx').on(table.verificationStatus),
    index('evidence_current_idx').on(table.subjectType, table.subjectId)
      .where(sql`${table.isCurrent} = true and ${table.revokedAt} is null`),
    check('evidence_strength_range', sql`${table.strength} is null or ${table.strength} between 0 and 100`),
    check('evidence_expiry_after_capture', sql`${table.expiresAt} is null or ${table.expiresAt} > ${table.capturedAt}`),
  ],
);

/* -------------------------------------------------------------------------- */
/* verification records (append-only trust ledger)                             */
/* -------------------------------------------------------------------------- */

/**
 * Append-only trust ledger.
 *
 * `subjectType` + `subjectId` identify the claim directly, and `evidenceId` is a
 * nullable link to the artefact that was checked. Keeping both (rather than reaching
 * the subject through evidence) means a decision survives even when the artefact is
 * deleted, and the ledger can be queried by claim without a join.
 */
export const verificationRecords = pgTable(
  'verification_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subjectType: evidenceSubjectTypeEnum('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    evidenceId: uuid('evidence_id').references(() => evidence.id, { onDelete: 'set null' }),

    method: verificationMethodEnum('method').notNull(),
    decision: verificationDecisionEnum('decision').notNull(),
    resultingStatus: verificationStatusEnum('resulting_status').notNull(),

    reviewerId: uuid('reviewer_id').references(() => users.id, { onDelete: 'set null' }),
    /** Authority for the decision: an org membership, not just a user. */
    reviewerOrganizationId: uuid('reviewer_organization_id'),
    notes: text('notes'),
    /** Redacted reference to what was checked (document id, source URL, ...). */
    reference: text('reference'),

    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: uuid('revoked_by').references(() => users.id, { onDelete: 'set null' }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('verification_records_subject_idx').on(table.subjectType, table.subjectId, table.decidedAt),
    index('verification_records_evidence_idx').on(table.evidenceId),
    index('verification_records_reviewer_idx').on(table.reviewerId, table.decidedAt),
    index('verification_records_review_queue_idx').on(table.decidedAt),
    index('verification_records_needs_info_idx')
      .on(table.decidedAt)
      .where(sql`${table.decision} = 'NEEDS_INFO'`),
    index('verification_records_active_idx')
      .on(table.subjectType, table.subjectId)
      .where(sql`${table.revokedAt} is null`),
  ],
);

/* -------------------------------------------------------------------------- */
/* verification submissions                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The review queue.
 *
 * A submission is a request to raise a claim's trust level. It is deliberately a
 * separate table rather than a flag on `evidence`: a queue needs an explicit state,
 * an assignee, a requested verification method and a decision trail, and overloading
 * `evidence` with workflow state would conflate "what proves this" with "who is
 * looking at it".
 *
 * The authoritative trust level still lives in `verification_records`. This table is
 * the workflow around it, never the source of truth.
 */
export const verificationSubmissions = pgTable(
  'verification_submissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    subjectType: evidenceSubjectTypeEnum('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),

    /** The evidence offered in support of this claim. */
    evidenceId: uuid('evidence_id').references(() => evidence.id, { onDelete: 'set null' }),
    documentId: uuid('document_id'),

    requestedMethod: verificationMethodEnum('requested_method').notNull().default('DOCUMENT'),
    status: varchar('status', { length: 24 }).notNull().default('PENDING'),

    /** What the claimant asserts, in their own words. */
    note: text('note'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),

    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    reviewNote: text('review_note'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),

    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('verification_submissions_user_idx').on(table.userId, table.createdAt),
    index('verification_submissions_queue_idx').on(table.status, table.requestedAt),
    index('verification_submissions_subject_idx').on(table.subjectType, table.subjectId),
    index('verification_submissions_assigned_idx').on(table.assignedTo, table.status),
    check(
      'verification_submissions_status',
      sql`${table.status} in ('PENDING','IN_REVIEW','APPROVED','REJECTED','NEEDS_INFO','WITHDRAWN')`,
    ),
    check(
      'verification_submissions_decided_has_date',
      sql`${table.status} not in ('APPROVED','REJECTED','NEEDS_INFO') or ${table.decidedAt} is not null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* reports & moderation                                                        */
/* -------------------------------------------------------------------------- */

export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reporterId: uuid('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    targetType: reportTargetTypeEnum('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    reason: varchar('reason', { length: 64 }).notNull(),
    description: text('description').notNull(),
    status: reportStatusEnum('status').notNull().default('OPEN'),

    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    resolution: text('resolution'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('reports_status_idx').on(table.status, table.createdAt),
    index('reports_target_idx').on(table.targetType, table.targetId),
    index('reports_reporter_idx').on(table.reporterId),
    check(
      'reports_resolved_requires_resolution',
      sql`${table.status} not in ('RESOLVED','DISMISSED') or ${table.resolvedAt} is not null`,
    ),
  ],
);

/**
 * Admin actions that change a user's access: suspension, flagging, verification
 * overrides. Separate from `audit_logs` (which is a general append-only stream)
 * so the admin UI can show "why is this account flagged" without scanning logs.
 */
export const moderationActions = pgTable(
  'moderation_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    adminId: uuid('admin_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    targetUserId: uuid('target_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    action: varchar('action', { length: 48 }).notNull(),
    reason: text('reason').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('moderation_target_idx').on(table.targetUserId, table.createdAt),
    index('moderation_admin_idx').on(table.adminId, table.createdAt),
    index('moderation_action_idx').on(table.action),
  ],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const verificationSubmissionsRelations = relations(
  verificationSubmissions,
  ({ one, many }) => ({
    claimant: one(users, { fields: [verificationSubmissions.userId], references: [users.id] }),
    reviewer: one(users, { fields: [verificationSubmissions.decidedBy], references: [users.id] }),
    assignee: one(users, { fields: [verificationSubmissions.assignedTo], references: [users.id] }),
    evidence: one(evidence, {
      fields: [verificationSubmissions.evidenceId],
      references: [evidence.id],
    }),
    records: many(verificationRecords),
  }),
);

export const evidenceRelations = relations(evidence, ({ one, many }) => ({
  user: one(users, { fields: [evidence.userId], references: [users.id] }),
  verificationRecords: many(verificationRecords),
}));

export const verificationRecordsRelations = relations(verificationRecords, ({ one }) => ({
  artefact: one(evidence, {
    fields: [verificationRecords.evidenceId],
    references: [evidence.id],
  }),
  reviewer: one(users, { fields: [verificationRecords.reviewerId], references: [users.id] }),
}));

export const reportsRelations = relations(reports, ({ one }) => ({
  reporter: one(users, { fields: [reports.reporterId], references: [users.id] }),
}));

export const moderationActionsRelations = relations(moderationActions, ({ one }) => ({
  admin: one(users, { fields: [moderationActions.adminId], references: [users.id] }),
  targetUser: one(users, { fields: [moderationActions.targetUserId], references: [users.id] }),
}));

export type EvidenceRow = typeof evidence.$inferSelect;
export type VerificationRecordRow = typeof verificationRecords.$inferSelect;
export type VerificationSubmissionRow = typeof verificationSubmissions.$inferSelect;
export type ReportRow = typeof reports.$inferSelect;

/** Polymorphic anchors supported by the evidence store. */
export type EvidenceSubjectType = (typeof evidenceSubjectTypeEnum.enumValues)[number];

/**
 * Maps each polymorphic subject to its physical table. Used to validate
 * `subjectId` references before insert (the DB cannot enforce a polymorphic FK),
 * and by the cascade-cleanup path when a claim is deleted.
 */
export const EVIDENCE_SUBJECT_TABLES = {
  USER_SKILL: 'user_skills',
  PROJECT: 'projects',
  MILESTONE: 'project_milestones',
  EDUCATION: 'education',
  EXPERIENCE: 'experiences',
  CERTIFICATION: 'certifications',
  ACHIEVEMENT: 'achievements',
  ASSESSMENT: 'assessments',
  LEARNING_ACTIVITY: 'learning_activities',
  DOCUMENT: 'documents',
  GOAL: 'goals',
} as const satisfies Record<EvidenceSubjectType, string>;