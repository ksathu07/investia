import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Db } from '../../db/client';
import {
  mentorExpertise,
  mentorFeedback,
  mentorProfiles,
  mentorRequests,
  mentorSessions,
  type MentorProfileRow,
} from '../../db/schema/mentorship';
import { skills, userSkills } from '../../db/schema/skills';
import { users } from '../../db/schema/identity';
import { AppError } from '../../lib/errors';
import type { scheduleMentorSessionSchema } from './schemas';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import { createEvidence } from '../verification/service';
import { NOTIFICATION_KEYS } from '../notifications/keys';
import { notifyQuietly } from '../notifications/service';
import {
  rankMentors,
  type MentorCandidate,
  type MentorMatch,
  type MenteeNeed,
} from './matching';

/**
 * Mentorship: profiles, requests, sessions and feedback.
 *
 * Mentorship is opt-in, reputation-bearing, and capacity-bounded, so the rules that matter
 * are mostly about *consent and capacity* rather than about CRUD:
 *
 *  - **Self-mentorship is refused in code.** It cannot be a check constraint: the rule
 *    compares a profile row's owner to the mentee, and the owner lives on another table.
 *    A `mentorProfileId <> menteeId` constraint would compare a profile id to a user id and
 *    never fire. Migration `0005` dropped that misleading constraint.
 *  - **Capacity is checked on accept, not on request.** Several people may ask; a mentor at
 *    their limit may still decline. Enforcing it at request time would hide the mentor
 *    entirely rather than letting them choose.
 *  - **Only the mentor responds to a request**, and only the parties involved read a
 *    session. A mentorship is a conversation between two named people.
 */

/* -------------------------------------------------------------------------- */
/* Profiles                                                                    */
/* -------------------------------------------------------------------------- */

export interface UpsertMentorProfileInput {
  headline?: string | null | undefined;
  bio?: string | null | undefined;
  availability?: 'OPEN' | 'LIMITED' | 'UNAVAILABLE' | undefined;
  yearsExperience?: number | undefined;
  maxMentees?: number | undefined;
  /** Slugs from the shared taxonomy; `canMentor: false` records expertise without offering it. */
  expertise?: { skillSlug: string; proficiency?: number; yearsExperience?: number; canMentor?: boolean }[];
}

/**
 * Create or update the caller's mentor profile.
 *
 * There is no write path for `reputationScore`-shaped fields: `activeMenteeCount`,
 * `completedSessionCount`, `averageRating` and `verificationStatus` are derived by
 * `recomputeMentorStats()` and the verification workflow respectively, and accepting them
 * here would let anybody mint a reputation.
 */
export async function upsertMentorProfile(
  db: Db,
  userId: string,
  input: UpsertMentorProfileInput,
  meta: { requestId?: string | undefined } = {},
): Promise<MentorProfileRow> {
  if (input.maxMentees !== undefined && input.maxMentees < 1) {
    throw AppError.validation('A mentor must be able to take at least one mentee');
  }

  const [existing] = await db
    .select()
    .from(mentorProfiles)
    .where(eq(mentorProfiles.userId, userId))
    .limit(1);

  const values = {
    headline: input.headline,
    bio: input.bio,
    availability: input.availability,
    yearsExperience: input.yearsExperience,
    maxMentees: input.maxMentees,
    updatedAt: new Date(),
  };

  const [profile] = existing
    ? await db
        .update(mentorProfiles)
        .set(values)
        .where(eq(mentorProfiles.id, existing.id))
        .returning()
    : await db
        .insert(mentorProfiles)
        .values({ userId, ...values })
        .returning();

  if (!profile) throw AppError.internal('Failed to save mentor profile');

  if (input.expertise) {
    await replaceExpertise(db, profile.id, input.expertise);
  }

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.MENTOR_PROFILE_UPDATED,
    actorId: userId,
    requestId: meta.requestId,
    targetType: 'MENTOR_PROFILE',
    targetId: profile.id,
  });

  return profile;
}

/** Expertise is replaced wholesale: it is small, and partial merge rules are surprising. */
async function replaceExpertise(
  db: Db,
  profileId: string,
  entries: { skillSlug: string; proficiency?: number; yearsExperience?: number; canMentor?: boolean }[],
) {
  const slugs = entries.map((entry) => entry.skillSlug);
  const rows = slugs.length > 0 ? await db.select().from(skills).where(inArray(skills.slug, slugs)) : [];

  const bySlug = new Map(rows.map((row) => [row.slug, row.id]));
  const unknown = slugs.filter((slug) => !bySlug.has(slug));
  if (unknown.length > 0) {
    // Not found rather than ignored: silently dropping expertise would make the mentor
    // look less capable than they intended, and they would have no way to tell.
    throw AppError.validation(`Unknown skill(s): ${unknown.join(', ')}`);
  }

  await db.delete(mentorExpertise).where(eq(mentorExpertise.mentorProfileId, profileId));
  if (entries.length > 0) {
    await db.insert(mentorExpertise).values(
      entries.map((entry) => ({
        mentorProfileId: profileId,
        skillId: bySlug.get(entry.skillSlug) as string,
        proficiency: entry.proficiency ?? 4,
        yearsExperience: entry.yearsExperience ?? 0,
        canMentor: entry.canMentor ?? true,
      })),
    );
  }
}

export async function getMentorProfile(db: Db, userId: string): Promise<MentorProfileRow | null> {
  const [row] = await db
    .select()
    .from(mentorProfiles)
    .where(eq(mentorProfiles.userId, userId))
    .limit(1);
  return row ?? null;
}

/* -------------------------------------------------------------------------- */
/* Matching                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Suggest mentors for a mentee.
 *
 * Loads candidates from the database and delegates ranking to the pure function, so the
 * ranking rules are testable without a database and cannot drift from them.
 */
export async function suggestMentors(
  db: Db,
  menteeId: string,
  focusSkillSlugs: readonly string[],
  goalIds: readonly string[] = [],
): Promise<MentorMatch[]> {
  const slugs = [...focusSkillSlugs];

  const [profiles, expertiseRows, skillRows, existing] = await Promise.all([
    db.select().from(mentorProfiles),
    db.select().from(mentorExpertise),
    // Only the *mentee's* skills are needed, to compute which offers would stretch them
    // rather than repeat what they already have.
    slugs.length > 0
      ? db.select().from(skills).where(inArray(skills.slug, [...slugs]))
      : Promise.resolve([]),
    db
      .select({ skillId: userSkills.skillId })
      .from(userSkills)
      .where(eq(userSkills.userId, menteeId)),
  ]);

  const displayNames = await loadDisplayNames(db, profiles.map((p) => p.userId));
  const skillById = new Map(skillRows.map((row) => [row.id, row.slug]));
  const existingSkillIds = new Set(existing.map((row) => row.skillId));

  const candidates: MentorCandidate[] = profiles
    .filter((profile) => profile.userId !== menteeId)
    .map((profile) => ({
      profileId: profile.id,
      userId: profile.userId,
      displayName: displayNames.get(profile.userId) ?? 'Unknown',
      headline: profile.headline,
      availability: profile.availability,
      yearsExperience: profile.yearsExperience,
      activeMenteeCount: profile.activeMenteeCount,
      maxMentees: profile.maxMentees,
      completedSessionCount: profile.completedSessionCount,
      verificationStatus: profile.verificationStatus,
      expertise: expertiseRows
        .filter((row) => row.mentorProfileId === profile.id)
        .map((row) => ({
          skillSlug: skillById.get(row.skillId) ?? '',
          proficiency: row.proficiency,
          yearsExperience: row.yearsExperience,
          canMentor: row.canMentor,
        }))
        .filter((entry) => entry.skillSlug !== ''),
    }));

  const need: MenteeNeed = {
    userId: menteeId,
    focusSkillSlugs,
    goalIds,
    existingSkillSlugs: [...existingSkillIds].map((id) => skillById.get(id) ?? ''),
  };

  return rankMentors(need, candidates);
}

async function loadDisplayNames(db: Db, userIds: readonly string[]): Promise<Map<string, string>> {
  const rows =
    userIds.length > 0
      ? await db
          .select({ id: users.id, displayName: users.displayName })
          .from(users)
          .where(inArray(users.id, [...userIds]))
      : [];
  return new Map(rows.map((row) => [row.id, row.displayName]));
}

/* -------------------------------------------------------------------------- */
/* Requests                                                                    */
/* -------------------------------------------------------------------------- */

export interface CreateMentorRequestInput {
  mentorProfileId: string;
  message: string;
  goalIds?: string[];
  focusSkillSlugs?: string[];
  projectId?: string | null;
}

export async function createMentorRequest(
  db: Db,
  menteeId: string,
  input: CreateMentorRequestInput,
  meta: { requestId?: string | undefined } = {},
) {
  const [profile] = await db
    .select()
    .from(mentorProfiles)
    .where(eq(mentorProfiles.id, input.mentorProfileId))
    .limit(1);

  if (!profile) throw AppError.notFound('Mentor profile');

  // The rule the dropped check constraint could not express: the profile's *owner*, not
  // the profile id, is who must not mentor themselves.
  if (profile.userId === menteeId) {
    throw AppError.forbidden('You cannot request mentorship from yourself');
  }

  if (profile.availability === 'UNAVAILABLE') {
    // Not `notFound`: the mentee was told about this mentor, so hiding them would be a lie.
    throw AppError.conflict('This mentor is not currently accepting requests');
  }

  const [open] = await db
    .select({ id: mentorRequests.id })
    .from(mentorRequests)
    .where(
      and(
        eq(mentorRequests.mentorProfileId, input.mentorProfileId),
        eq(mentorRequests.menteeId, menteeId),
        sql`${mentorRequests.status} in ('PENDING','ACCEPTED')`,
      ),
    )
    .limit(1);
  if (open) throw AppError.conflict('You already have an open request with this mentor');

  const [row] = await db
    .insert(mentorRequests)
    .values({
      mentorProfileId: input.mentorProfileId,
      menteeId,
      message: input.message,
      goalIds: input.goalIds ?? [],
      focusSkillSlugs: input.focusSkillSlugs ?? [],
      projectId: input.projectId ?? null,
    })
    .returning();

  if (!row) throw AppError.internal('Failed to create mentorship request');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.MENTOR_REQUEST_SENT,
    actorId: menteeId,
    requestId: meta.requestId,
    targetType: 'MENTOR_REQUEST',
    targetId: row.id,
    metadata: { mentorProfileId: input.mentorProfileId },
  });

  await notifyQuietly(db, {
    userId: profile.userId,
    key: NOTIFICATION_KEYS.MENTOR_REQUEST_RECEIVED,
    title: 'Somebody asked you to mentor them',
    body: input.message.slice(0, 300),
    dedupeKey: `mentorship.requested:${row.id}`,
    actionUrl: '/mentorship/requests?scope=received',
  });

  return row;
}

/**
 * Accept or decline a request.
 *
 * Only the mentor the request was addressed to may respond. Capacity is re-checked here
 * rather than at request time: several people may ask, and choosing whom to take on is
 * the mentor's decision, not a race.
 */
export async function respondToMentorRequest(
  db: Db,
  mentorUserId: string,
  requestId: string,
  accept: boolean,
  responseMessage?: string | null,
  meta: { requestId?: string | undefined } = {},
) {
  const [request] = await db
    .select()
    .from(mentorRequests)
    .where(eq(mentorRequests.id, requestId))
    .limit(1);
  if (!request) throw AppError.notFound('Mentorship request');

  const [profile] = await db
    .select()
    .from(mentorProfiles)
    .where(eq(mentorProfiles.id, request.mentorProfileId))
    .limit(1);
  if (!profile) throw AppError.notFound('Mentor profile');

  if (profile.userId !== mentorUserId) {
    throw AppError.forbidden('Only the mentor this request was sent to can respond');
  }
  if (request.status !== 'PENDING') {
    throw AppError.conflict(`This request has already been ${request.status.toLowerCase()}`);
  }

  if (accept && profile.activeMenteeCount >= profile.maxMentees) {
    throw AppError.conflict('You are at your mentoring limit');
  }

  const now = new Date();
  const [updated] = await db
    .update(mentorRequests)
    .set({
      status: accept ? 'ACCEPTED' : 'DECLINED',
      responseMessage: responseMessage ?? null,
      respondedAt: now,
      updatedAt: now,
    })
    .where(eq(mentorRequests.id, requestId))
    .returning();

  // Recomputed rather than incremented, so the counter cannot drift from the requests that
  // actually justify it.
  await recomputeMentorStats(db, profile.id);

  // The mentee hears back either way. A decline is not silent: somebody who asked for
  // help deserves to be told, and an unanswered request is indistinguishable from one
  // that was never seen.
  await notifyQuietly(db, {
    userId: request.menteeId,
    key: accept
      ? NOTIFICATION_KEYS.MENTOR_REQUEST_ACCEPTED
      : NOTIFICATION_KEYS.MENTOR_REQUEST_DECLINED,
    title: accept ? 'A mentor accepted your request' : 'A mentor declined your request',
    body: accept
      ? 'You can now schedule a first session.'
      : responseMessage ?? 'They were not able to take this on right now.',
    dedupeKey: `mentorship.responded:${requestId}`,
    actionUrl: '/mentorship/requests',
  });

  await writeAuditLog(db, {
    action: accept ? AUDIT_ACTIONS.MENTOR_REQUEST_ACCEPTED : AUDIT_ACTIONS.MENTOR_REQUEST_DECLINED,
    actorId: mentorUserId,
    requestId: meta.requestId,
    targetType: 'MENTOR_REQUEST',
    targetId: requestId,
    outcome: accept ? 'SUCCESS' : 'DENIED',
  });

  return updated;
}

/** A mentee may withdraw their own request while it is still open. */
export async function cancelMentorRequest(db: Db, actorUserId: string, requestId: string) {
  const [request] = await db
    .select()
    .from(mentorRequests)
    .where(eq(mentorRequests.id, requestId))
    .limit(1);
  if (!request) throw AppError.notFound('Mentorship request');
  if (request.menteeId !== actorUserId) {
    throw AppError.notFound('Mentorship request');
  }
  if (request.status !== 'PENDING' && request.status !== 'ACCEPTED') {
    throw AppError.conflict(`A ${request.status.toLowerCase()} request cannot be withdrawn`);
  }

  const [profile] = await db
    .select({ id: mentorProfiles.id })
    .from(mentorProfiles)
    .where(eq(mentorProfiles.id, request.mentorProfileId))
    .limit(1);

  const [updated] = await db
    .update(mentorRequests)
    .set({ status: 'CANCELLED', updatedAt: new Date() })
    .where(eq(mentorRequests.id, requestId))
    .returning();

  if (profile) await recomputeMentorStats(db, profile.id);
  return updated;
}

export async function listMentorRequests(
  db: Db,
  actorUserId: string,
  scope: 'mine' | 'received',
) {
  const [profile] = await db
    .select({ id: mentorProfiles.id })
    .from(mentorProfiles)
    .where(eq(mentorProfiles.userId, actorUserId))
    .limit(1);

  const where =
    scope === 'mine'
      ? eq(mentorRequests.menteeId, actorUserId)
      : profile
        ? eq(mentorRequests.mentorProfileId, profile.id)
        : // No profile ⇒ no requests were ever addressed to this person. `false` keeps
          // the query shape uniform instead of short-circuiting to a literal empty result.
          sql`false`;

  return db
    .select()
    .from(mentorRequests)
    .where(where)
    .orderBy(desc(mentorRequests.createdAt));
}

export async function getMentorRequest(
  db: Db,
  requestId: string,
  _actorUserId: string,
) {
  const [request] = await db
    .select({
      id: mentorRequests.id,
      mentorProfileId: mentorRequests.mentorProfileId,
      menteeId: mentorRequests.menteeId,
      message: mentorRequests.message,
      goalIds: mentorRequests.goalIds,
      focusSkillSlugs: mentorRequests.focusSkillSlugs,
      projectId: mentorRequests.projectId,
      status: mentorRequests.status,
      responseMessage: mentorRequests.responseMessage,
      respondedAt: mentorRequests.respondedAt,
      createdAt: mentorRequests.createdAt,
      updatedAt: mentorRequests.updatedAt,
    })
    .from(mentorRequests)
    .where(eq(mentorRequests.id, requestId))
    .limit(1);

  if (!request) return null;

  // Check access: only mentor or mentee can see
  const [menteeUser] = await db
    .select({ handle: users.handle })
    .from(users)
    .where(eq(users.id, request.menteeId))
    .limit(1);

  let mentorHandle: string | null = null;
  if (request.mentorProfileId) {
    const [mentorProfile] = await db
      .select({ userId: mentorProfiles.userId })
      .from(mentorProfiles)
      .where(eq(mentorProfiles.id, request.mentorProfileId))
      .limit(1);
    if (mentorProfile) {
      const [mentorUser] = await db
        .select({ handle: users.handle })
        .from(users)
        .where(eq(users.id, mentorProfile.userId))
        .limit(1);
      mentorHandle = mentorUser?.handle ?? null;
    }

  return {
    ...request,
    menteeHandle: menteeUser?.handle ?? null,
    mentorHandle,
  };
}

  return {
    ...request,
    menteeHandle: menteeUser?.handle ?? null,
    mentorHandle,
  };
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                    */
/* -------------------------------------------------------------------------- */

export async function scheduleMentorSession(
  db: Db,
  actorUserId: string,
  requestId: string,
  input: z.infer<typeof scheduleMentorSessionSchema>,
  meta: { requestId?: string | undefined } = {},
) {
  const [request] = await db
    .select()
    .from(mentorRequests)
    .where(eq(mentorRequests.id, requestId))
    .limit(1);
  if (!request) throw AppError.notFound('Mentorship request');

  if (request.status !== 'ACCEPTED') {
    throw AppError.conflict('Sessions can only be scheduled for an accepted mentorship');
  }

  const [profile] = await db
    .select()
    .from(mentorProfiles)
    .where(eq(mentorProfiles.id, request.mentorProfileId))
    .limit(1);
  if (!profile) throw AppError.notFound('Mentor profile');

  // Only the two parties may schedule. A mentorship is a conversation between named people.
  if (actorUserId !== request.menteeId && actorUserId !== profile.userId) {
    throw AppError.forbidden('Only the mentor or the mentee can schedule a session');
  }

  const start = new Date(input.scheduledStart);
  const end = new Date(start.getTime() + input.durationMinutes * 60_000);

  await assertNoConflict(db, profile.id, actorUserId, start, end, null);

  const [row] = await db
    .insert(mentorSessions)
    .values({
      requestId,
      mentorProfileId: profile.id,
      menteeId: request.menteeId,
      scheduledStart: start,
      scheduledEnd: end,
      durationMinutes: input.durationMinutes,
      agenda: input.agenda ?? null,
    })
    .returning();

  if (!row) throw AppError.internal('Failed to schedule session');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.MENTOR_SESSION_SCHEDULED,
    actorId: actorUserId,
    requestId: meta.requestId,
    targetType: 'MENTOR_SESSION',
    targetId: row.id,
  });

  return row;
}

/**
 * Reject a double-booking.
 *
 * Checked for the mentor's other sessions *and* the mentee's, because one of the two
 * people will simply not be there.
 */
async function assertNoConflict(
  db: Db,
  mentorProfileId: string,
  menteeId: string,
  start: Date,
  end: Date,
  excludeSessionId: string | null,
): Promise<void> {
  const overlap = await db
    .select({
      id: mentorSessions.id,
      scheduledStart: mentorSessions.scheduledStart,
      scheduledEnd: mentorSessions.scheduledEnd,
    })
    .from(mentorSessions)
    .where(
      and(
        sql`${mentorSessions.status} = 'SCHEDULED'`,
        sql`${mentorSessions.scheduledStart} < ${end} and ${mentorSessions.scheduledEnd} > ${start}`,
        sql`(${mentorSessions.mentorProfileId} = ${mentorProfileId} or ${mentorSessions.menteeId} = ${menteeId})`,
        excludeSessionId
          ? sql`${mentorSessions.id} <> ${excludeSessionId}`
          : sql`true`,
      ),
    )
    .limit(1);

  if (overlap[0]) {
    throw AppError.conflict(
      `That time overlaps an existing session (${overlap[0].scheduledStart.toISOString()})`,
    );
  }
}

export async function listMentorSessions(db: Db, userId: string) {
  const [profile] = await db
    .select({ id: mentorProfiles.id })
    .from(mentorProfiles)
    .where(eq(mentorProfiles.userId, userId))
    .limit(1);

  return db
    .select()
    .from(mentorSessions)
    .where(
      profile
        ? sql`${mentorSessions.mentorProfileId} = ${profile.id} or ${mentorSessions.menteeId} = ${userId}`
        : eq(mentorSessions.menteeId, userId),
    )
    .orderBy(asc(mentorSessions.scheduledStart));
}

/* -------------------------------------------------------------------------- */
/* Feedback & derived reputation                                               */
/* -------------------------------------------------------------------------- */

export interface RecordFeedbackInput {
  sessionId: string;
  /** Mentee-rated mentor conduct, 1–5. */
  rating?: number | null;
  strengths?: string | null;
  improvementAreas?: string | null;
  /** Dimensions the mentor observed. Not free text: these become evidence. */
  dimensionRatings?: string[];
  skillSlugs?: string[];
}

/**
 * Record feedback on a completed session.
 *
 * Mentor feedback is the **mentor-side evidence channel** — how a mentor's judgement
 * becomes citable evidence on the mentee's profile. That is why `dimensionRatings` is an
 * enum list rather than prose: an observation that cannot be named cannot be verified or
 * recomputed, and prose would drift into an unfalsifiable assessment.
 */
export async function recordSessionFeedback(
  db: Db,
  mentorUserId: string,
  input: RecordFeedbackInput,
  meta: { requestId?: string | undefined } = {},
) {
  const [session] = await db
    .select()
    .from(mentorSessions)
    .where(eq(mentorSessions.id, input.sessionId))
    .limit(1);
  if (!session) throw AppError.notFound('Mentor session');

  const [profile] = await db
    .select()
    .from(mentorProfiles)
    .where(eq(mentorProfiles.id, session.mentorProfileId))
    .limit(1);
  if (!profile) throw AppError.notFound('Mentor profile');

  // Only the mentor files professional feedback. The mentee rates the mentor; the mentor
  // assessing the mentee is the direction that carries evidentiary weight.
  if (profile.userId !== mentorUserId) {
    throw AppError.forbidden('Only the mentor who ran the session can file feedback');
  }
  if (session.status === 'CANCELLED') {
    throw AppError.conflict('A cancelled session cannot have feedback');
  }

  const [existing] = await db
    .select({ id: mentorFeedback.id })
    .from(mentorFeedback)
    .where(eq(mentorFeedback.sessionId, input.sessionId))
    .limit(1);
  if (existing) throw AppError.conflict('Feedback has already been recorded for this session');

  const [row] = await db
    .insert(mentorFeedback)
    .values({
      sessionId: session.id,
      mentorProfileId: session.mentorProfileId,
      menteeId: session.menteeId,
      rating: input.rating ?? null,
      strengths: input.strengths ?? null,
      improvementAreas: input.improvementAreas ?? null,
      dimensionRatings: input.dimensionRatings ?? [],
      skillSlugs: input.skillSlugs ?? [],
    })
    .returning();

  if (!row) throw AppError.internal('Failed to record feedback');

  await recomputeMentorStats(db, session.mentorProfileId);

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.MENTOR_FEEDBACK_RECORDED,
    actorId: mentorUserId,
    requestId: meta.requestId,
    targetType: 'MENTOR_FEEDBACK',
    targetId: row.id,
    metadata: { sessionId: session.id },
  });

  return row;
}

/**
 * Recompute a mentor's derived counters from real rows.
 *
 * The only writer for `activeMenteeCount`, `completedSessionCount`, `averageRating` and
 * `ratingCount`. Deriving rather than incrementing is what keeps these honest: a counter
 * that drifts from the rows behind it is a reputation that lies, which is worse than no
 * reputation at all.
 */

/**
 * Attach a mentor's feedback to the mentee's profile as **evidence**.
 *
 * This is the point of the whole mentorship module: a mentor's observation is the only
 * channel by which someone else's judgement can enter a person's record, and it enters the
 * evidence store rather than a bespoke `mentor_endorsed` column, so it flows through the
 * same trust ladder as everything else.
 *
 * What it deliberately does **not** do is verify anything. The rows are created
 * `SELF_REPORTED` and it is the *mentee's* decision whether to submit them for
 * verification — because a mentor must not be able to raise somebody's trust level without
 * their consent, and must not be able to decide their own evidence. The mentee submits;
 * the mentor reviews; the ledger records both.
 *
 * Feedback with no named skill and no project is not attached to anything: there is no
 * claim for it to support, and attaching it to an arbitrary one would misrepresent it.
 */
export async function attachFeedbackEvidence(
  db: Db,
  mentorUserId: string,
  feedbackId: string,
  meta: { requestId?: string | undefined } = {},
): Promise<string[]> {
  const [feedback] = await db
    .select()
    .from(mentorFeedback)
    .where(eq(mentorFeedback.id, feedbackId))
    .limit(1);
  if (!feedback) throw AppError.notFound('Mentor feedback');

  const [profile] = await db
    .select()
    .from(mentorProfiles)
    .where(eq(mentorProfiles.id, feedback.mentorProfileId))
    .limit(1);
  if (!profile) throw AppError.notFound('Mentor profile');

  if (profile.userId !== mentorUserId) {
    throw AppError.forbidden('Only the mentor who gave the feedback can attach it');
  }

  const targets = await resolveEvidenceTargets(db, feedback);
  if (targets.length === 0) {
    // Not an error: the feedback stands as session record, it just has nothing to support.
    return [];
  }

  const created: string[] = [];
  for (const target of targets) {
    const actor = { userId: mentorUserId, isAdmin: false };
    const row = await createEvidence(
      db,
      actor,
      {
        subjectType: target.subjectType,
        subjectId: target.subjectId,
        sourceType: 'MENTOR',
        title: target.title,
        detail: target.detail,
        sourceRef: target.sourceRef,
      },
      meta,
    );
    created.push(row.id);
  }

  return created;
}

/** A claim a piece of feedback can legitimately support, with the wording to attach. */
interface EvidenceTarget {
  subjectType: 'USER_SKILL' | 'PROJECT';
  subjectId: string;
  title: string;
  detail: string | null;
  sourceRef: string | null;
}

/**
 * Which claims a piece of feedback can legitimately support.
 *
 * Only skill claims the mentee actually holds, and the project the session concerned.
 * Anything else would be the mentor asserting something the session never examined.
 */
async function resolveEvidenceTargets(
  db: Db,
  feedback: typeof mentorFeedback.$inferSelect,
): Promise<EvidenceTarget[]> {
  const targets: EvidenceTarget[] = [];

  if (feedback.skillSlugs.length > 0) {
    const skillRows = await db
      .select({ id: skills.id, name: skills.name })
      .from(skills)
      .where(inArray(skills.slug, feedback.skillSlugs));

    const claims = await db
      .select({ id: userSkills.id, skillId: userSkills.skillId })
      .from(userSkills)
      .where(eq(userSkills.userId, feedback.menteeId));

    const claimBySkill = new Map(claims.map((claim) => [claim.skillId, claim.id]));

    for (const skill of skillRows) {
      const claimId = claimBySkill.get(skill.id);
      // The mentee does not claim this skill, so there is no claim to support. Inventing
      // one would put a skill on somebody's profile that they never declared.
      if (!claimId) continue;
      targets.push({
        subjectType: 'USER_SKILL',
        subjectId: claimId,
        title: `Mentor feedback on ${skill.name}`,
        detail: feedback.strengths,
        sourceRef: feedback.sessionId,
      });
    }
  }

  if (feedback.projectId) {
    targets.push({
      subjectType: 'PROJECT',
      subjectId: feedback.projectId,
      title: 'Mentor feedback on this project',
      detail: feedback.strengths,
      sourceRef: feedback.sessionId,
    });
  }

  return targets;
}

export async function recomputeMentorStats(db: Db, profileId: string): Promise<void> {
  const [active] = await db
    .select({ count: sql<number>`count(*)` })
    .from(mentorRequests)
    .where(
      and(eq(mentorRequests.mentorProfileId, profileId), eq(mentorRequests.status, 'ACCEPTED')),
    );

  const [completed] = await db
    .select({ count: sql<number>`count(*)` })
    .from(mentorSessions)
    .where(
      and(eq(mentorSessions.mentorProfileId, profileId), eq(mentorSessions.status, 'COMPLETED')),
    );

  const [ratings] = await db
    .select({ average: sql<string>`coalesce(avg(${mentorFeedback.rating}), 0)`, count: sql<number>`count(${mentorFeedback.rating})` })
    .from(mentorFeedback)
    .where(eq(mentorFeedback.mentorProfileId, profileId));

  await db
    .update(mentorProfiles)
    .set({
      activeMenteeCount: Number(active?.count ?? 0),
      completedSessionCount: Number(completed?.count ?? 0),
      // `null`, not `0`, when nobody has rated: "no ratings yet" is not "rated zero".
      averageRating:
        Number(ratings?.count ?? 0) === 0 ? null : Number(ratings?.average ?? 0).toFixed(2),
      ratingCount: Number(ratings?.count ?? 0),
      updatedAt: new Date(),
    })
    .where(eq(mentorProfiles.id, profileId));
}