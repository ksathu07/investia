import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  projectMemberRoleEnum,
  projectMilestoneStatusEnum,
  projectStatusEnum,
  verificationStatusEnum,
} from './enums';
import { users } from './identity';
import { projectSkills, skills } from './skills';
import type { EvidenceRow } from './trust';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/* -------------------------------------------------------------------------- */
/* projects                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Project Intelligence record.
 *
 * Structured fields (problem, solution, architecture, metrics, impact) exist as
 * real columns rather than a single blob because they are searched, filtered,
 * aggregated and rendered independently — "healthcare projects", "projects with a
 * deployed demo" and "projects whose testing milestone is behind" are all queries.
 */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    title: varchar('title', { length: 200 }).notNull(),
    slug: varchar('slug', { length: 160 }).notNull(),
    summary: text('summary'),
    problem: text('problem'),
    targetUsers: text('target_users'),
    solution: text('solution'),
    architecture: text('architecture'),
    impact: text('impact'),

    status: projectStatusEnum('status').notNull().default('IDEA'),
    domain: varchar('domain', { length: 80 }),
    repositoryUrl: text('repository_url'),
    demoUrl: text('demo_url'),
    documentationUrl: text('documentation_url'),
    /** Denormalised technology list for filtering; the normalised truth is `project_skills`. */
    technologies: text('technologies')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),

    startedOn: date('started_on'),
    targetCompletionOn: date('target_completion_on'),
    completedOn: date('completed_on'),

    /**
     * Complexity signals, stated by members and adjusted only by evidence review.
     * These feed the `project_complexity` potential dimension.
     */
    complexityLevel: integer('complexity_level').notNull().default(1),
    userCountAtScale: integer('user_count_at_scale').notNull().default(0),

    /**
     * Health metrics maintained by `recomputeProjectHealth()`.
     * `milestoneProgressPercent` is the mean progress across milestones weighted by
     * order — a single honest number instead of a hand-typed percentage.
     */
    milestoneProgressPercent: integer('milestone_progress_percent').notNull().default(0),
    healthScore: integer('health_score').notNull().default(0),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }),

    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    isPublic: boolean('is_public').notNull().default(true),
    isDemo: boolean('is_demo').notNull().default(false),

    ...timestamps,
  },
  (table) => [
    uniqueIndex('projects_slug_uq').on(table.slug),
    index('projects_owner_idx').on(table.ownerId, table.updatedAt),
    index('projects_status_idx').on(table.status),
    index('projects_domain_idx').on(table.domain),
    index('projects_public_updated_idx').on(table.isPublic, table.updatedAt),
    check('projects_complexity_range', sql`${table.complexityLevel} between 1 and 5`),
    check(
      'projects_milestone_progress_range',
      sql`${table.milestoneProgressPercent} between 0 and 100`,
    ),
    check('projects_health_range', sql`${table.healthScore} between 0 and 100`),
    check(
      'projects_user_count_non_negative',
      sql`${table.userCountAtScale} >= 0`,
    ),
    check(
      'projects_completed_requires_date',
      sql`${table.status} <> 'COMPLETED' or ${table.completedOn} is not null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* project members                                                             */
/* -------------------------------------------------------------------------- */

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    memberRole: projectMemberRoleEnum('member_role').notNull().default('CONTRIBUTOR'),
    title: varchar('title', { length: 160 }),
    contributionPercent: integer('contribution_percent'),
    joinedOn: date('joined_on'),
    leftOn: date('left_on'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.userId] }),
    index('project_members_user_idx').on(table.userId),
    check(
      'project_members_contribution_range',
      sql`${table.contributionPercent} is null or ${table.contributionPercent} between 0 and 100`,
    ),
    check(
      'project_members_date_order',
      sql`${table.leftOn} is null or ${table.joinedOn} is null or ${table.leftOn} >= ${table.joinedOn}`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* project milestones                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Milestones are the backbone of both project progress AND milestone-based
 * support release. `orderIndex` gives deterministic sequencing; `progressPercent`
 * is member-reported and capped at 100.
 */
export const projectMilestones = pgTable(
  'project_milestones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),

    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    status: projectMilestoneStatusEnum('status').notNull().default('PLANNED'),
    orderIndex: integer('order_index').notNull().default(0),
    progressPercent: integer('progress_percent').notNull().default(0),

    dueOn: date('due_on'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),

    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('project_milestones_project_idx').on(table.projectId, table.orderIndex),
    index('project_milestones_status_idx').on(table.status),
    uniqueIndex('project_milestones_order_uq').on(table.projectId, table.orderIndex),
    check('project_milestones_progress_range', sql`${table.progressPercent} between 0 and 100`),
    check(
      'project_milestones_complete_has_date',
      sql`${table.status} not in ('COMPLETE','VERIFIED') or ${table.completedAt} is not null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* project metrics (time-series)                                               */
/* -------------------------------------------------------------------------- */

/**
 * Append-only metric snapshots, e.g. users, stars, uptime. Kept as a time series
 * (not a single mutable column) so "growth over time" charts show real history
 * instead of a decorative line. Written by integrations, never by the UI.
 */
export const projectMetrics = pgTable(
  'project_metrics',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    metricKey: varchar('metric_key', { length: 64 }).notNull(),
    metricValue: numeric('metric_value', { precision: 20, scale: 4 }).notNull(),
    unit: varchar('unit', { length: 24 }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    source: varchar('source', { length: 48 }).notNull().default('MANUAL'),
    isDemo: boolean('is_demo').notNull().default(false),
  },
  (table) => [
    uniqueIndex('project_metrics_project_key_time_uq').on(
      table.projectId,
      table.metricKey,
      table.recordedAt,
    ),
    index('project_metrics_lookup_idx').on(table.projectId, table.metricKey, table.recordedAt),
  ],
);

/* -------------------------------------------------------------------------- */
/* project tags                                                                */
/* -------------------------------------------------------------------------- */

export const projectTags = pgTable(
  'project_tags',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    tag: varchar('tag', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.tag] }),
    index('project_tags_tag_idx').on(table.tag),
  ],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const projectsRelations = relations(projects, ({ one, many }) => ({
  owner: one(users, { fields: [projects.ownerId], references: [users.id] }),
  members: many(projectMembers),
  milestones: many(projectMilestones),
  metrics: many(projectMetrics),
  tags: many(projectTags),
  projectSkills: many(projectSkills),
}));

export const projectMembersRelations = relations(projectMembers, ({ one }) => ({
  project: one(projects, { fields: [projectMembers.projectId], references: [projects.id] }),
  user: one(users, { fields: [projectMembers.userId], references: [users.id] }),
}));

export const projectMilestonesRelations = relations(projectMilestones, ({ one }) => ({
  project: one(projects, {
    fields: [projectMilestones.projectId],
    references: [projects.id],
  }),
}));

export const projectMetricsRelations = relations(projectMetrics, ({ one }) => ({
  project: one(projects, { fields: [projectMetrics.projectId], references: [projects.id] }),
}));

export const projectsSkillRelation = relations(projectSkills, ({ one }) => ({
  project: one(projects, { fields: [projectSkills.projectId], references: [projects.id] }),
  skill: one(skills, { fields: [projectSkills.skillId], references: [skills.id] }),
}));

export type ProjectRow = typeof projects.$inferSelect;
export type ProjectMilestoneRow = typeof projectMilestones.$inferSelect;
export type ProjectMemberRow = typeof projectMembers.$inferSelect;
export type ProjectMetricRow = typeof projectMetrics.$inferSelect;

/** Read model assembled by the projects module for project detail pages. */
export interface ProjectDetail {
  project: ProjectRow;
  milestones: ProjectMilestoneRow[];
  members: (ProjectMemberRow & { user: { id: string; handle: string; displayName: string } })[];
  skills: (typeof skills.$inferSelect)[];
  tags: { tag: string }[];
  metrics: ProjectMetricRow[];
  evidence: EvidenceRow[];
}