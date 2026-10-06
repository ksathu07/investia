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
  contributionTypeEnum,
  disputeStatusEnum,
  supportKindEnum,
  supportMilestoneStatusEnum,
  supportStateEnum,
  verificationStatusEnum,
} from './enums';
import { organizations, users } from './identity';
import { projects } from './projects';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/* -------------------------------------------------------------------------- */
/* support campaigns                                                           */
/* -------------------------------------------------------------------------- */

/**
 * COMPLIANCE NOTE — read before modifying this table.
 *
 * INVESTIO models *support*, not securities. Deliberate omissions:
 *  - no `equity`, `share`, `valuation`, `ownership`, `dividend`, `roi`, `exit`
 *  - no promise of return of any kind
 *  - no investor-to-investor trading
 *
 * `supportKind` includes an explicit `FINANCIAL_INVESTMENT_DISABLED` value so that
 * enabling a regulated model later is an explicit, reviewed change (new enum
 * value + legal sign-off + provider integration), never an accidental drift.
 *
 * A schema test (`tests/unit/schema-guardrails.test.ts`) asserts the forbidden column
 * names never reappear. It reads the Drizzle sources with comments and string literals
 * blanked, so the prose above documenting the omissions is not mistaken for a violation
 * while a real column added later would be caught.
 */
export const supportCampaigns = pgTable(
  'support_campaigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Talent or organization raising support. */
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),

    title: varchar('title', { length: 200 }).notNull(),
    description: text('description').notNull(),
    narrative: text('narrative'),
    supportKind: supportKindEnum('support_kind').notNull(),

    /** Target amount is a *goal*, not a promise of outcome. */
    targetAmount: numeric('target_amount', { precision: 18, scale: 2 }),
    currency: varchar('currency', { length: 3 }).notNull().default('INR'),
    raisedAmount: numeric('raised_amount', { precision: 18, scale: 2 })
      .notNull()
      .default('0'),
    contributorCount: integer('contributor_count').notNull().default(0),

    state: supportStateEnum('state').notNull().default('PENDING'),
    statusMessage: text('status_message'),

    /** Filled once a compliant payment provider is connected. */
    paymentProvider: varchar('payment_provider', { length: 32 }),
    paymentProviderAccountId: varchar('payment_provider_account_id', { length: 128 }),

    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    isPublic: boolean('is_public').notNull().default(false),
    /** Set together with `isPublic`, and paired by `support_campaigns_public_requires_disclosure`. */
    riskDisclosureVersion: varchar('risk_disclosure_version', { length: 16 }),

    /** Who reviewed this campaign, and when. Null until somebody has looked at it. */
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),

    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('support_campaigns_owner_idx').on(table.ownerId, table.state),
    index('support_campaigns_project_idx').on(table.projectId),
    index('support_campaigns_state_idx').on(table.state, table.createdAt),
    index('support_campaigns_kind_idx').on(table.supportKind),
    check('support_campaigns_target_non_negative', sql`${table.targetAmount} is null or ${table.targetAmount} >= 0`),
    check('support_campaigns_raised_non_negative', sql`${table.raisedAmount} >= 0`),
    check('support_campaigns_currency_format', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      'support_campaigns_no_investment_kind',
      sql`${table.supportKind} <> 'FINANCIAL_INVESTMENT_DISABLED' or ${table.paymentProvider} is null`,
    ),
    // The disclosure is not a UI concern. A campaign that is public without the version
    // attached is collecting support against terms the contributor never saw, so the
    // pairing is a database invariant rather than something a component remembers to render.
    check(
      'support_campaigns_public_requires_disclosure',
      sql`${table.isPublic} = false or ${table.riskDisclosureVersion} is not null`,
    ),
    check(
      'support_campaigns_approved_is_public',
      sql`${table.state} <> 'APPROVED' or ${table.isPublic} = true`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* support milestones                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Release conditions. `requiredProjectMilestoneId` ties the release to real,
 * evidenced project work — support is released against *verified completion*,
 * not elapsed time or self-declaration.
 */
export const supportMilestones = pgTable(
  'support_milestones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => supportCampaigns.id, { onDelete: 'cascade' }),

    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    status: supportMilestoneStatusEnum('status').notNull().default('PLANNED'),
    orderIndex: integer('order_index').notNull().default(0),

    /** Portion of the campaign target unlocked at this milestone. Sums to ≤ 100. */
    releasePercent: numeric('release_percent', { precision: 5, scale: 2 })
      .notNull()
      .default('0'),
    targetAmount: numeric('target_amount', { precision: 18, scale: 2 }),
    releasedAmount: numeric('released_amount', { precision: 18, scale: 2 })
      .notNull()
      .default('0'),

    requiredProjectMilestoneId: uuid('required_project_milestone_id'),
    requiredEvidenceId: uuid('required_evidence_id'),
    targetDate: timestamp('target_date', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),

    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('support_milestones_campaign_idx').on(table.campaignId, table.orderIndex),
    index('support_milestones_status_idx').on(table.status),
    uniqueIndex('support_milestones_order_uq').on(table.campaignId, table.orderIndex),
    check('support_milestones_release_range', sql`${table.releasePercent} between 0 and 100`),
    check('support_milestones_released_non_negative', sql`${table.releasedAmount} >= 0`),
    check(
      'support_milestones_complete_has_date',
      sql`${table.status} not in ('COMPLETE','VERIFIED') or ${table.completedAt} is not null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* support contributions                                                       */
/* -------------------------------------------------------------------------- */

/**
 * One supporter's commitment to one campaign.
 *
 * `providerRef` is the idempotency anchor: re-posting the same reference is a
 * no-op, which is what prevents double counting when a payment webhook retries.
 */
export const supportContributions = pgTable(
  'support_contributions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => supportCampaigns.id, { onDelete: 'cascade' }),
    contributorId: uuid('contributor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** Specific release tranche this contribution is earmarked for. */
    milestoneId: uuid('milestone_id').references(() => supportMilestones.id, {
      onDelete: 'set null',
    }),

    contributionType: contributionTypeEnum('contribution_type').notNull().default('MONETARY'),
    amount: numeric('amount', { precision: 18, scale: 2 }),
    currency: varchar('currency', { length: 3 }).notNull().default('INR'),
    /** For IN_KIND / ADVISORY support. */
    inKindDescription: text('in_kind_description'),
    inKindHours: numeric('in_kind_hours', { precision: 8, scale: 2 }),

    state: supportStateEnum('state').notNull().default('PENDING'),
    paymentProvider: varchar('payment_provider', { length: 32 }),
    providerRef: varchar('provider_ref', { length: 160 }),
    idempotencyKey: varchar('idempotency_key', { length: 80 }),

    message: text('message'),
    isAnonymous: boolean('is_anonymous').notNull().default(false),

    approvedAt: timestamp('approved_at', { withTimezone: true }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),

    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('support_contributions_campaign_idx').on(table.campaignId, table.state),
    index('support_contributions_contributor_idx').on(table.contributorId, table.createdAt),
    index('support_contributions_milestone_idx').on(table.milestoneId, table.state),
    uniqueIndex('support_contributions_provider_ref_uq')
      .on(table.campaignId, table.providerRef)
      .where(sql`${table.providerRef} is not null`),
    uniqueIndex('support_contributions_idempotency_uq')
      .on(table.contributorId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    check('support_contributions_amount_non_negative', sql`${table.amount} is null or ${table.amount} >= 0`),
    check(
      'support_contributions_monetary_requires_amount',
      sql`${table.contributionType} <> 'MONETARY' or ${table.amount} is not null`,
    ),
    check(
      'support_contributions_non_monetary_requires_description',
      sql`${table.contributionType} = 'MONETARY' or ${table.inKindDescription} is not null`,
    ),
    check(
      'support_contributions_currency_format',
      sql`${table.currency} ~ '^[A-Z]{3}$'`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* disputes                                                                    */
/* -------------------------------------------------------------------------- */

export const supportDisputes = pgTable(
  'support_disputes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    contributionId: uuid('contribution_id')
      .notNull()
      .references(() => supportContributions.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => supportCampaigns.id, { onDelete: 'cascade' }),
    raisedBy: uuid('raised_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),

    reason: varchar('reason', { length: 64 }).notNull(),
    description: text('description').notNull(),
    status: disputeStatusEnum('status').notNull().default('OPEN'),
    resolution: text('resolution'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),

    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('support_disputes_campaign_idx').on(table.campaignId, table.status),
    index('support_disputes_status_idx').on(table.status, table.createdAt),
    uniqueIndex('support_disputes_open_per_contribution_uq')
      .on(table.contributionId)
      .where(sql`${table.status} in ('OPEN','UNDER_REVIEW')`),
    check(
      'support_disputes_resolved_has_resolution',
      sql`${table.status} not in ('RESOLVED','REJECTED') or ${table.resolution} is not null`,
    ),
  ],
);

/**
 * Immutable transition journal for support state changes.
 * The state column on a row tells you *where* it is; this tells you *how it got
 * there* and *who did it*, which is what makes disputes auditable.
 */
export const supportStateHistory = pgTable(
  'support_state_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    contributionId: uuid('contribution_id')
      .notNull()
      .references(() => supportContributions.id, { onDelete: 'cascade' }),
    fromState: supportStateEnum('from_state'),
    toState: supportStateEnum('to_state').notNull(),
    changedBy: uuid('changed_by').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('support_state_history_contribution_idx').on(table.contributionId, table.createdAt)],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const supportCampaignsRelations = relations(supportCampaigns, ({ one, many }) => ({
  owner: one(users, { fields: [supportCampaigns.ownerId], references: [users.id] }),
  organization: one(organizations, {
    fields: [supportCampaigns.organizationId],
    references: [organizations.id],
  }),
  project: one(projects, { fields: [supportCampaigns.projectId], references: [projects.id] }),
  milestones: many(supportMilestones),
  contributions: many(supportContributions),
}));

export const supportMilestonesRelations = relations(supportMilestones, ({ one }) => ({
  campaign: one(supportCampaigns, {
    fields: [supportMilestones.campaignId],
    references: [supportCampaigns.id],
  }),
}));

export const supportContributionsRelations = relations(supportContributions, ({ one }) => ({
  campaign: one(supportCampaigns, {
    fields: [supportContributions.campaignId],
    references: [supportCampaigns.id],
  }),
  contributor: one(users, { fields: [supportContributions.contributorId], references: [users.id] }),
  milestone: one(supportMilestones, {
    fields: [supportContributions.milestoneId],
    references: [supportMilestones.id],
  }),
}));

export const supportDisputesRelations = relations(supportDisputes, ({ one }) => ({
  contribution: one(supportContributions, {
    fields: [supportDisputes.contributionId],
    references: [supportContributions.id],
  }),
  campaign: one(supportCampaigns, {
    fields: [supportDisputes.campaignId],
    references: [supportCampaigns.id],
  }),
}));

export type SupportCampaignRow = typeof supportCampaigns.$inferSelect;
export type SupportMilestoneRow = typeof supportMilestones.$inferSelect;
export type SupportContributionRow = typeof supportContributions.$inferSelect;