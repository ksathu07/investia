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

import {
  organizationMemberRoleEnum,
  organizationTypeEnum,
  userStatusEnum,
  visibilityEnum,
} from './enums';

/** Columns shared by every user-owned table. */
const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/* -------------------------------------------------------------------------- */
/* users                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Credentials live here and only here — never on `profiles`.
 * `passwordHash` is a `scrypt` digest; `passwordVersion` allows a future
 * transparent migration to Argon2id (see docs/SECURITY.md).
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 320 }).notNull(),
    emailNormalized: varchar('email_normalized', { length: 320 }).notNull(),
    passwordHash: text('password_hash'),
    passwordVersion: integer('password_version').notNull().default(1),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    status: userStatusEnum('status').notNull().default('PENDING_VERIFICATION'),
    displayName: varchar('display_name', { length: 120 }).notNull(),
    handle: varchar('handle', { length: 40 }).notNull(),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    suspensionReason: text('suspension_reason'),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    // Case-insensitive uniqueness handled by normalising to lowercase on write.
    uniqueIndex('users_email_normalized_uq').on(table.emailNormalized),
    uniqueIndex('users_handle_uq').on(table.handle),
    index('users_status_idx').on(table.status),
    index('users_created_at_idx').on(table.createdAt),
    index('users_is_demo_idx').on(table.isDemo),
    check('users_handle_format', sql`${table.handle} ~ '^[a-z0-9][a-z0-9_-]{2,39}$'`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;

/* -------------------------------------------------------------------------- */
/* roles / capabilities / assignments                                         */
/* -------------------------------------------------------------------------- */

/**
 * Roles are data so new roles can be added without code changes.
 * Capabilities are the code-level contract (`src/server/auth/capabilities.ts`);
 * `role_capabilities` maps the two.
 */
export const roles = pgTable(
  'roles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: varchar('code', { length: 32 }).notNull(),
    label: varchar('label', { length: 64 }).notNull(),
    description: text('description'),
    /** Wildcard role grants every capability. Only ADMIN may hold this. */
    isSuperuser: boolean('is_superuser').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('roles_code_uq').on(table.code)],
);

export const roleCapabilities = pgTable(
  'role_capabilities',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    capability: varchar('capability', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.capability] })],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.roleId] }),
    index('user_roles_role_idx').on(table.roleId),
  ],
);

/* -------------------------------------------------------------------------- */
/* sessions                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Server-side sessions. The cookie carries a 32-byte random opaque token;
 * only its SHA-256 hash is stored here, so a database leak cannot be
 * replayed as a login. Sessions are revocable and auditable.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /** Absolute lifetime; a session cannot outlive this. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: varchar('revoked_reason', { length: 64 }),
    ip: varchar('ip', { length: 64 }),
    userAgent: text('user_agent'),
    /** Rotated-to session id, for compromise tracing. */
    rotatedFrom: uuid('rotated_from'),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('sessions_token_hash_uq').on(table.tokenHash),
    index('sessions_user_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
    index('sessions_active_idx').on(table.userId, table.expiresAt),
    index('sessions_ip_idx').on(table.ip),
  ],
);

export type SessionRow = typeof sessions.$inferSelect;

/* -------------------------------------------------------------------------- */
/* email verification / password reset tokens                                  */
/* -------------------------------------------------------------------------- */

export const emailVerificationTokens = pgTable(
  'email_verification_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    purpose: varchar('purpose', { length: 32 }).notNull().default('VERIFY_EMAIL'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('email_tokens_hash_uq').on(table.tokenHash),
    index('email_tokens_user_idx').on(table.userId, table.purpose),
    index('email_tokens_expires_idx').on(table.expiresAt),
  ],
);

/* -------------------------------------------------------------------------- */
/* organizations                                                               */
/* -------------------------------------------------------------------------- */

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 160 }).notNull(),
    slug: varchar('slug', { length: 80 }).notNull(),
    type: organizationTypeEnum('type').notNull().default('COMPANY'),
    description: text('description'),
    websiteUrl: text('website_url'),
    logoUrl: text('logo_url'),
    location: varchar('location', { length: 160 }),
    /** Domains that count as authoritative for this org (e.g. acme.edu). */
    verifiedEmailDomains: text('verified_email_domains')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('organizations_slug_uq').on(table.slug),
    index('organizations_type_idx').on(table.type),
  ],
);

export const organizationMembers = pgTable(
  'organization_members',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    memberRole: organizationMemberRoleEnum('member_role').notNull().default('MEMBER'),
    title: varchar('title', { length: 120 }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.userId] }),
    index('organization_members_user_idx').on(table.userId),
  ],
);

/* -------------------------------------------------------------------------- */
/* profiles & privacy                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Presentation layer, strictly 1:1 with `users`. Contains no credentials and
 * no AI-derived claims (those live in `ai_twins` / `potential_assessments`).
 */
export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    headline: varchar('headline', { length: 160 }),
    bio: text('bio'),
    avatarUrl: text('avatar_url'),
    coverUrl: text('cover_url'),
    location: varchar('location', { length: 160 }),
    timezone: varchar('timezone', { length: 64 }),
    currentFocus: text('current_focus'),
    /** Public, non-sensitive, user-written. Not inferred by AI. */
    interests: text('interests')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    languages: text('languages')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    profileCompletion: integer('profile_completion').notNull().default(0),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('profiles_user_uq').on(table.userId),
    index('profiles_location_idx').on(table.location),
    check('profiles_completion_range', sql`${table.profileCompletion} between 0 and 100`),
  ],
);

export const profileLinks = pgTable(
  'profile_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: varchar('label', { length: 64 }).notNull(),
    url: text('url').notNull(),
    kind: varchar('kind', { length: 32 }).notNull().default('OTHER'),
    visibility: visibilityEnum('visibility').notNull().default('PUBLIC'),
    sortOrder: integer('sort_order').notNull().default(0),
    ...timestamps,
  },
  (table) => [index('profile_links_user_idx').on(table.userId, table.sortOrder)],
);

/**
 * Explicit, per-section privacy matrix. Every field defaults to PUBLIC except
 * contact details, which default to PRIVATE (`defaultPrivacy()` in the profile
 * module). A missing row means "use the default" — so deleting a row can never
 * accidentally expose data.
 */
export const profilePrivacy = pgTable(
  'profile_privacy',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    section: varchar('section', { length: 48 }).notNull(),
    visibility: visibilityEnum('visibility').notNull().default('PUBLIC'),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('profile_privacy_user_section_uq').on(table.userId, table.section),
  ],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const usersRelations = relations(users, ({ many }) => ({
  roles: many(userRoles),
  sessions: many(sessions),
  profile: many(profiles),
}));

export const rolesRelations = relations(roles, ({ many }) => ({
  assignments: many(userRoles),
  capabilities: many(roleCapabilities),
}));

export const userRolesRelations = relations(userRoles, ({ one }) => ({
  user: one(users, { fields: [userRoles.userId], references: [users.id] }),
  role: one(roles, { fields: [userRoles.roleId], references: [roles.id] }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const profilesRelations = relations(profiles, ({ one }) => ({
  user: one(users, { fields: [profiles.userId], references: [users.id] }),
}));

export const organizationsRelations = relations(organizations, ({ many }) => ({
  members: many(organizationMembers),
}));

export const organizationMembersRelations = relations(organizationMembers, ({ one }) => ({
  organization: one(organizations, {
    fields: [organizationMembers.organizationId],
    references: [organizations.id],
  }),
  user: one(users, { fields: [organizationMembers.userId], references: [users.id] }),
}));