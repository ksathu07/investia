import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  messageThreadKindEnum,
  notificationChannelEnum,
} from './enums';
import { users } from './identity';

/* -------------------------------------------------------------------------- */
/* notifications                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Notification keys are text (not an enum) because the product adds event types
 * continuously; a migration per new notification type would be pure friction.
 * The set of keys the platform emits is documented and typed in
 * `modules/notifications/keys.ts`, so the UI can never reference an unknown key.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    key: varchar('key', { length: 64 }).notNull(),
    channel: notificationChannelEnum('channel').notNull().default('IN_APP'),
    title: varchar('title', { length: 200 }).notNull(),
    body: text('body').notNull(),

    /** Deep link target within the app, e.g. `/projects/<id>`. */
    actionUrl: text('action_url'),
    /** Entity the notification refers to, for dedupe and grouping. */
    subjectType: varchar('subject_type', { length: 48 }),
    subjectId: uuid('subject_id'),
    /** Populated when a duplicate is suppressed, so nothing is silently dropped. */
    dedupeKey: varchar('dedupe_key', { length: 160 }),

    payload: jsonb('payload').$type<Record<string, unknown>>(),
    readAt: timestamp('read_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    failureReason: text('failure_reason'),

    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('notifications_user_unread_idx')
      .on(table.userId, table.createdAt)
      .where(sql`${table.readAt} is null`),
    index('notifications_user_idx').on(table.userId, table.createdAt),
    index('notifications_delivery_idx').on(table.channel, table.deliveredAt),
    index('notifications_subject_idx').on(table.subjectType, table.subjectId),
    uniqueIndex('notifications_dedupe_uq')
      .on(table.userId, table.dedupeKey)
      .where(sql`${table.dedupeKey} is not null`),
  ],
);

/**
 * Per-user, per-key delivery preferences.
 * A missing row means "use the key's default" (documented in keys.ts), so a new
 * notification type never needs a backfill migration.
 */
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 64 }).notNull(),
    inAppEnabled: boolean('in_app_enabled').notNull().default(true),
    emailEnabled: boolean('email_enabled').notNull().default(false),
    emailDigest: varchar('email_digest', { length: 16 }).notNull().default('IMMEDIATE'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.key] }),
    check(
      'notification_preferences_digest',
      sql`${table.emailDigest} in ('IMMEDIATE','DAILY','WEEKLY','NEVER')`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* messaging                                                                   */
/* -------------------------------------------------------------------------- */

export const messageThreads = pgTable(
  'message_threads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: messageThreadKindEnum('kind').notNull().default('DIRECT'),
    subject: varchar('subject', { length: 200 }),
    /** Contextual link, e.g. the support campaign or project being discussed. */
    contextType: varchar('context_type', { length: 48 }),
    contextId: uuid('context_id'),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    isClosed: boolean('is_closed').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('message_threads_last_message_idx').on(table.lastMessageAt),
    index('message_threads_context_idx').on(table.contextType, table.contextId),
  ],
);

export const messageThreadParticipants = pgTable(
  'message_thread_participants',
  {
    threadId: uuid('thread_id')
      .notNull()
      .references(() => messageThreads.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.threadId, table.userId] }),
    index('message_thread_participants_user_idx').on(table.userId, table.lastReadAt),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => messageThreads.id, { onDelete: 'cascade' }),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),

    body: text('body').notNull(),
    /** Set when a message is flagged or removed by moderation. */
    isRemoved: boolean('is_removed').notNull().default(false),
    removedReason: text('removed_reason'),
    removedBy: uuid('removed_by').references(() => users.id, { onDelete: 'set null' }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (table) => [
    index('messages_thread_created_idx').on(table.threadId, table.createdAt),
    index('messages_sender_idx').on(table.senderId),
    check('messages_body_not_blank', sql`length(btrim(${table.body})) > 0`),
  ],
);

/* -------------------------------------------------------------------------- */
/* ops: audit, jobs, rate limits                                               */
/* -------------------------------------------------------------------------- */

/**
 * Append-only audit log. Written by the audit module for security-relevant and
 * business-critical actions. Never updated, never deleted by application code.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requestId: varchar('request_id', { length: 64 }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorRole: varchar('actor_role', { length: 32 }),
    action: varchar('action', { length: 64 }).notNull(),
    targetType: varchar('target_type', { length: 48 }),
    targetId: uuid('target_id'),
    outcome: varchar('outcome', { length: 16 }).notNull().default('SUCCESS'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    /** Field-level before/after for mutable resources. Must never contain secrets. */
    diff: jsonb('diff').$type<Record<string, { from: unknown; to: unknown }>>(),
    ip: varchar('ip', { length: 64 }),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_logs_actor_idx').on(table.actorId, table.createdAt),
    index('audit_logs_target_idx').on(table.targetType, table.targetId, table.createdAt),
    index('audit_logs_action_idx').on(table.action, table.createdAt),
    index('audit_logs_created_idx').on(table.createdAt),
    check(
      'audit_logs_outcome',
      sql`${table.outcome} in ('SUCCESS','FAILURE','DENIED')`,
    ),
  ],
);

/**
 * Durable job queue.
 *
 * Chosen over an in-process queue because AI regeneration, document extraction and
 * notification fan-out must survive a restart and must be observable by admins.
 * A worker claims rows with `FOR UPDATE SKIP LOCKED`, so scaling out is safe.
 */
export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobType: varchar('job_type', { length: 48 }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('PENDING'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    result: jsonb('result').$type<Record<string, unknown>>(),

    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    runAfter: timestamp('run_after', { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedBy: varchar('locked_by', { length: 64 }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    lastError: text('last_error'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('jobs_claim_idx').on(table.status, table.runAfter),
    index('jobs_type_idx').on(table.jobType, table.createdAt),
    check(
      'jobs_status',
      sql`${table.status} in ('PENDING','RUNNING','SUCCEEDED','FAILED','DEAD')`,
    ),
    check('jobs_attempts_non_negative', sql`${table.attempts} >= 0`),
  ],
);

/**
 * Rate-limit buckets.
 *
 * Postgres-backed buckets make limits correct across instances without adding a
 * Redis dependency. Memory buckets are used in dev/tests for speed; the driver is
 * selected by `RATE_LIMIT_DRIVER`.
 */
export const rateLimitBuckets = pgTable(
  'rate_limit_buckets',
  {
    key: varchar('key', { length: 200 }).notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.key, table.windowStart] }),
    index('rate_limit_expires_idx').on(table.expiresAt),
    check('rate_limit_count_non_negative', sql`${table.count} >= 0`),
  ],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, { fields: [notifications.userId], references: [users.id] }),
}));

export const messageThreadsRelations = relations(messageThreads, ({ many }) => ({
  participants: many(messageThreadParticipants),
  messages: many(messages),
}));

export const messageThreadParticipantsRelations = relations(
  messageThreadParticipants,
  ({ one }) => ({
    thread: one(messageThreads, {
      fields: [messageThreadParticipants.threadId],
      references: [messageThreads.id],
    }),
    user: one(users, { fields: [messageThreadParticipants.userId], references: [users.id] }),
  }),
);

export const messagesRelations = relations(messages, ({ one }) => ({
  thread: one(messageThreads, { fields: [messages.threadId], references: [messageThreads.id] }),
  sender: one(users, { fields: [messages.senderId], references: [users.id] }),
}));

export type NotificationRow = typeof notifications.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;