import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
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
  mentorAvailabilityEnum,
  mentorRequestStatusEnum,
  mentorSessionStatusEnum,
  verificationStatusEnum,
} from './enums';
import { users } from './identity';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/* -------------------------------------------------------------------------- */
/* mentor profiles                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Mentorship is opt-in and reputation-bearing, so it gets first-class tables
 * rather than a flag on `users`. `reputationScore` is computed from real sessions
 * and feedback (see `modules/mentors/reputation.ts`) — never self-declared.
 */
export const mentorProfiles = pgTable(
  'mentor_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    headline: varchar('headline', { length: 200 }),
    bio: text('bio'),
    availability: mentorAvailabilityEnum('availability').notNull().default('OPEN'),
    yearsExperience: integer('years_experience').notNull().default(0),
    maxMentees: integer('max_mentees').notNull().default(3),
    /** Denormalised counters, recomputed by `recomputeMentorStats()`. */
    activeMenteeCount: integer('active_mentee_count').notNull().default(0),
    completedSessionCount: integer('completed_session_count').notNull().default(0),
    averageRating: numeric('average_rating', { precision: 3, scale: 2 }),
    ratingCount: integer('rating_count').notNull().default(0),
    verificationStatus: verificationStatusEnum('verification_status')
      .notNull()
      .default('SELF_REPORTED'),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('mentor_profiles_user_uq').on(table.userId),
    index('mentor_profiles_availability_idx').on(table.availability),
    check('mentor_profiles_max_mentees_positive', sql`${table.maxMentees} > 0`),
    check(
      'mentor_profiles_rating_range',
      sql`${table.averageRating} is null or ${table.averageRating} between 0 and 5`,
    ),
  ],
);

/**
 * Normalised expertise, so mentor matching is a real index join on the shared
 * `skills` taxonomy instead of a text match.
 */
export const mentorExpertise = pgTable(
  'mentor_expertise',
  {
    mentorProfileId: uuid('mentor_profile_id')
      .notNull()
      .references(() => mentorProfiles.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id').notNull(),
    proficiency: integer('proficiency').notNull().default(4),
    yearsExperience: integer('years_experience').notNull().default(0),
    canMentor: boolean('can_mentor').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.mentorProfileId, table.skillId] }),
    index('mentor_expertise_skill_idx').on(table.skillId),
    check('mentor_expertise_proficiency_range', sql`${table.proficiency} between 1 and 5`),
  ],
);

/* -------------------------------------------------------------------------- */
/* mentorship requests & sessions                                              */
/* -------------------------------------------------------------------------- */

export const mentorRequests = pgTable(
  'mentor_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mentorProfileId: uuid('mentor_profile_id')
      .notNull()
      .references(() => mentorProfiles.id, { onDelete: 'cascade' }),
    menteeId: uuid('mentee_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    message: text('message').notNull(),
    /** Which of the mentee's goals this mentorship targets — drives match quality. */
    goalIds: uuid('goal_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** Skill slugs the mentee wants to develop. */
    focusSkillSlugs: text('focus_skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    projectId: uuid('project_id'),
    status: mentorRequestStatusEnum('status').notNull().default('PENDING'),
    responseMessage: text('response_message'),

    respondedAt: timestamp('responded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('mentor_requests_mentor_idx').on(table.mentorProfileId, table.status, table.createdAt),
    index('mentor_requests_mentee_idx').on(table.menteeId, table.status),
    // `mentorProfileId <> menteeId` would be nonsense: one is a profile row id and the
    // other a user id, so they are never equal and the check would never fire. The real
    // self-mentorship rule compares the profile's *owner* to the mentee, which the
    // database cannot express because the owner lives on `mentor_profiles`. It is
    // therefore enforced in `createMentorRequest()` and covered by tests, rather than
    // being given a check constraint that silently does nothing.
    check(
      'mentor_requests_responded_has_date',
      sql`${table.status} = 'PENDING' or ${table.respondedAt} is not null`,
    ),
  ],
);

export const mentorSessions = pgTable(
  'mentor_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requestId: uuid('request_id').references(() => mentorRequests.id, { onDelete: 'set null' }),
    mentorProfileId: uuid('mentor_profile_id')
      .notNull()
      .references(() => mentorProfiles.id, { onDelete: 'cascade' }),
    menteeId: uuid('mentee_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    scheduledStart: timestamp('scheduled_start', { withTimezone: true }).notNull(),
    scheduledEnd: timestamp('scheduled_end', { withTimezone: true }).notNull(),
    status: mentorSessionStatusEnum('status').notNull().default('SCHEDULED'),
    agenda: text('agenda'),
    /** Not the meeting link: a meeting provider can be wired in later. */
    meetingReference: varchar('meeting_reference', { length: 255 }),
    durationMinutes: integer('duration_minutes').notNull().default(60),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('mentor_sessions_mentor_idx').on(table.mentorProfileId, table.scheduledStart),
    index('mentor_sessions_mentee_idx').on(table.menteeId, table.scheduledStart),
    index('mentor_sessions_status_idx').on(table.status),
    check('mentor_sessions_time_order', sql`${table.scheduledEnd} > ${table.scheduledStart}`),
    check(
      'mentor_sessions_duration_positive',
      sql`${table.durationMinutes} > 0 and ${table.durationMinutes} <= 600`,
    ),
  ],
);

/**
 * Feedback is the mentor-side evidence channel: it is how a mentor's judgement
 * becomes citable evidence for the mentee's skill claims and potential analysis.
 */
export const mentorFeedback = pgTable(
  'mentor_feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => mentorSessions.id, { onDelete: 'cascade' }),
    mentorProfileId: uuid('mentor_profile_id')
      .notNull()
      .references(() => mentorProfiles.id, { onDelete: 'cascade' }),
    menteeId: uuid('mentee_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    /** 1..5, mentee-rated mentor conduct/professionalism. */
    rating: integer('rating'),
    strengths: text('strengths'),
    improvementAreas: text('improvement_areas'),
    /** Dimensions the mentor observed, e.g. `problem_solving`. */
    dimensionRatings: text('dimension_ratings')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    dimensionScores: text('dimension_scores')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    projectId: uuid('project_id'),
    skillSlugs: text('skill_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('mentor_feedback_session_uq').on(table.sessionId),
    index('mentor_feedback_mentee_idx').on(table.menteeId, table.createdAt),
    index('mentor_feedback_mentor_idx').on(table.mentorProfileId, table.createdAt),
    check('mentor_feedback_rating_range', sql`${table.rating} is null or ${table.rating} between 1 and 5`),
  ],
);

/* -------------------------------------------------------------------------- */
/* relations                                                                   */
/* -------------------------------------------------------------------------- */

export const mentorProfilesRelations = relations(mentorProfiles, ({ one, many }) => ({
  user: one(users, { fields: [mentorProfiles.userId], references: [users.id] }),
  expertise: many(mentorExpertise),
  requests: many(mentorRequests),
  sessions: many(mentorSessions),
}));

export const mentorExpertiseRelations = relations(mentorExpertise, ({ one }) => ({
  mentorProfile: one(mentorProfiles, {
    fields: [mentorExpertise.mentorProfileId],
    references: [mentorProfiles.id],
  }),
}));

export const mentorRequestsRelations = relations(mentorRequests, ({ one }) => ({
  mentorProfile: one(mentorProfiles, {
    fields: [mentorRequests.mentorProfileId],
    references: [mentorProfiles.id],
  }),
  mentee: one(users, { fields: [mentorRequests.menteeId], references: [users.id] }),
}));

export const mentorSessionsRelations = relations(mentorSessions, ({ one, many }) => ({
  mentorProfile: one(mentorProfiles, {
    fields: [mentorSessions.mentorProfileId],
    references: [mentorProfiles.id],
  }),
  mentee: one(users, { fields: [mentorSessions.menteeId], references: [users.id] }),
  feedback: many(mentorFeedback),
}));

export const mentorFeedbackRelations = relations(mentorFeedback, ({ one }) => ({
  session: one(mentorSessions, { fields: [mentorFeedback.sessionId], references: [mentorSessions.id] }),
}));

export type MentorProfileRow = typeof mentorProfiles.$inferSelect;
export type MentorRequestRow = typeof mentorRequests.$inferSelect;
export type MentorSessionRow = typeof mentorSessions.$inferSelect;
export type MentorFeedbackRow = typeof mentorFeedback.$inferSelect;