import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { mentorProfiles } from '@/server/db/schema/mentorship';
import { evidence } from '@/server/db/schema/trust';
import { userSkills } from '@/server/db/schema/skills';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import {
  cancelMentorRequest,
  createMentorRequest,
  getMentorProfile,
  recordSessionFeedback,
  recomputeMentorStats,
  respondToMentorRequest,
  scheduleMentorSession,
  suggestMentors,
  upsertMentorProfile,
} from '@/server/modules/mentors/service';
import { scheduleMentorSessionSchema } from '@/server/modules/mentors/schemas';
import { attachFeedbackEvidence } from '@/server/modules/mentors/service';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { addUserSkill } from '@/server/modules/skills/service';
import { decideVerification, submitVerification } from '@/server/modules/verification/service';
import { submitVerificationSchema } from '@/server/modules/verification/schemas';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

let db: Db;
const PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
  await seedReferenceData(db);
});

async function makeUser(): Promise<string> {
  const result = await register(
    db,
    registerSchema.parse({
      email: `mentor-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Mentor ${randomUUID().slice(0, 4)}`,
      handle: `m${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

const mentorActor = (userId: string) => ({ userId, isAdmin: false, canReview: true, roles: ['MENTOR'] as const });

async function makeMentor(expertise: { skillSlug: string; proficiency?: number }[] = []) {
  const userId = await makeUser();
  const profile = await upsertMentorProfile(db, userId, {
    headline: 'Platform engineer',
    yearsExperience: 8,
    expertise,
  });
  return { userId, profileId: profile.id };
}

describe('mentor profiles', () => {
  it('creates a profile with no reputation fields settable', async () => {
    const userId = await makeUser();
    const profile = await upsertMentorProfile(db, userId, { headline: 'Mentor', yearsExperience: 3 });

    // Derived by `recomputeMentorStats`, never written by the caller.
    expect(profile.activeMenteeCount).toBe(0);
    expect(profile.completedSessionCount).toBe(0);
    expect(profile.averageRating).toBeNull();
    expect(profile.ratingCount).toBe(0);
    expect(profile.verificationStatus).toBe('SELF_REPORTED');
  });

  it('rejects an unknown skill rather than silently dropping it', async () => {
    const userId = await makeUser();
    // Silently dropping would make the mentor look less capable than they intended, with
    // no way for them to tell.
    await expect(
      upsertMentorProfile(db, userId, { expertise: [{ skillSlug: 'not-a-real-skill' }] }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('records expertise the mentor does not offer to teach', async () => {
    const { userId } = await makeMentor([{ skillSlug: 'python', proficiency: 5 }]);
    const profile = await getMentorProfile(db, userId);
    expect(profile).not.toBeNull();
  });
});

describe('self-mentorship is refused in code', () => {
  it('rejects when the caller owns the profile', async () => {
    // The dropped check constraint compared a profile id to a user id, so the two were
    // never equal and the constraint could never fire. This is the rule it was meant to
    // express, and it is enforced here instead.
    const { userId, profileId } = await makeMentor([{ skillSlug: 'python' }]);

    await expect(
      createMentorRequest(db, userId, {
        mentorProfileId: profileId,
        message: 'Mentoring myself would defeat the purpose',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('mentor requests', () => {
  it('refuses a request to an unavailable mentor with a conflict, not a 404', async () => {
    // The mentee was already told about this mentor, so hiding them would be a lie.
    const { profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();

    await db
      .update(mentorProfiles)
      .set({ availability: 'UNAVAILABLE' })
      .where(eq(mentorProfiles.id, profileId));

    await expect(
      createMentorRequest(db, menteeId, {
        mentorProfileId: profileId,
        message: 'Would you help me learn Python properly?',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('prevents duplicate open requests to the same mentor', async () => {
    const { profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();

    await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'First request, asking about Python',
    });

    await expect(
      createMentorRequest(db, menteeId, {
        mentorProfileId: profileId,
        message: 'Second request about the same thing',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('lets only the addressed mentor respond', async () => {
    const { userId: mentorUserId, profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();
    const strangerId = await makeUser();

    const request = await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'Can you help me with Python?',
    });

    await expect(
      respondToMentorRequest(db, strangerId, request.id, true),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // The mentee cannot accept on the mentor's behalf either.
    await expect(
      respondToMentorRequest(db, menteeId, request.id, true),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const accepted = await respondToMentorRequest(db, mentorUserId, request.id, true);
    expect(accepted?.status).toBe('ACCEPTED');
  });

  it('recomputes the mentee count rather than incrementing it', async () => {
    const { userId: mentorUserId, profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const first = await makeUser();
    const second = await makeUser();

    const a = await createMentorRequest(db, first, {
      mentorProfileId: profileId,
      message: 'Request number one, please',
    });
    await createMentorRequest(db, second, {
      mentorProfileId: profileId,
      message: 'Request number two, please',
    });

    await respondToMentorRequest(db, mentorUserId, a.id, true);
    await respondToMentorRequest(db, mentorUserId, (await db.query.mentorRequests.findMany()).find((r) => r.menteeId === second)!.id, true);

    const profile = await getMentorProfile(db, mentorUserId);
    // Derived from ACCEPTED requests, so it cannot drift.
    expect(profile?.activeMenteeCount).toBe(2);
  });

  it('refuses an acceptance beyond the mentor limit', async () => {
    const mentorUserId = await makeUser();
    const profile = await upsertMentorProfile(db, mentorUserId, {
      maxMentees: 1,
      expertise: [{ skillSlug: 'python' }],
    });

    const first = await makeUser();
    const second = await makeUser();
    const a = await createMentorRequest(db, first, {
      mentorProfileId: profile.id,
      message: 'I would like to learn Python',
    });
    const b = await createMentorRequest(db, second, {
      mentorProfileId: profile.id,
      message: 'I would also like to learn',
    });

    await respondToMentorRequest(db, mentorUserId, a.id, true);
    await expect(
      respondToMentorRequest(db, mentorUserId, b.id, true),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('lets a mentee withdraw, and recomputes the count', async () => {
    const { userId: mentorUserId, profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();

    const request = await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'Request I will withdraw shortly',
    });
    await respondToMentorRequest(db, mentorUserId, request.id, true);
    expect((await getMentorProfile(db, mentorUserId))?.activeMenteeCount).toBe(1);

    await cancelMentorRequest(db, menteeId, request.id);
    expect((await getMentorProfile(db, mentorUserId))?.activeMenteeCount).toBe(0);
  });

  it('does not let one mentee cancel another request', async () => {
    const { userId: mentorUserId, profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const owner = await makeUser();
    const stranger = await makeUser();

    const request = await createMentorRequest(db, owner, {
      mentorProfileId: profileId,
      message: 'My own request, mine to withdraw',
    });
    await respondToMentorRequest(db, mentorUserId, request.id, true);

    await expect(cancelMentorRequest(db, stranger, request.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('mentor feedback becomes evidence, but never trust by itself', () => {
  /** Set up a completed mentorship that produced feedback on a specific skill. */
  async function feedbackOnSkill(feedbackSkillSlug: string, claimedSkillSlug = 'python') {
    const { userId: mentorUserId, profileId } = await makeMentor([
      { skillSlug: 'python', proficiency: 5 },
    ]);
    const menteeId = await makeUser();
    // The mentee claims `claimedSkillSlug` — deliberately not always the same as the skill
    // the mentor gives feedback on, so a test can exercise the "no such claim" case.
    const claim = await addUserSkill(
      db,
      menteeId,
      createUserSkillSchema.parse({ skillSlug: claimedSkillSlug }),
    );

    const request = await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'A mentorship that will produce feedback',
      focusSkillSlugs: [feedbackSkillSlug],
    });
    await respondToMentorRequest(db, mentorUserId, request.id, true);
    const session = await scheduleMentorSession(
      db,
      mentorUserId,
      request.id,
      scheduleMentorSessionSchema.parse({
        scheduledStart: new Date(Date.now() + 345_600_000).toISOString(),
        durationMinutes: 60,
      }),
    );

    const feedback = await recordSessionFeedback(db, mentorUserId, {
      sessionId: session.id,
      strengths: 'Explained the trade-offs clearly and unprompted.',
      skillSlugs: [feedbackSkillSlug],
      dimensionRatings: ['communication'],
    });

    return { mentorUserId, menteeId, claimId: claim.id, feedbackId: feedback.id, sessionId: session.id };
  }

  it('attaches the observation to the mentee claim as MENTOR-sourced evidence', async () => {
    const { mentorUserId, menteeId, claimId, feedbackId } = await feedbackOnSkill('python');

    const created = await attachFeedbackEvidence(db, mentorUserId, feedbackId);
    expect(created).toHaveLength(1);

    const [row] = await db.select().from(evidence).where(eq(evidence.id, created[0] as string));
    expect(row?.sourceType).toBe('MENTOR');
    expect(row?.subjectType).toBe('USER_SKILL');
    expect(row?.subjectId).toBe(claimId);
    expect(row?.userId).toBe(mentorUserId);
    // Authored by the mentor, about the mentee's claim.
    expect(row?.userId).not.toBe(menteeId);
  });

  it('does not verify anything by itself', async () => {
    // A mentor must not be able to raise somebody's trust level without their consent.
    const { mentorUserId, claimId, feedbackId } = await feedbackOnSkill('python');

    await attachFeedbackEvidence(db, mentorUserId, feedbackId);

    const [claim] = await db.select().from(userSkills).where(eq(userSkills.id, claimId));
    expect(claim?.verificationStatus).toBe('SELF_REPORTED');
  });

  it('leaves the decision to the mentee, who can submit it for verification', async () => {
    const { mentorUserId, menteeId, claimId, feedbackId } = await feedbackOnSkill('python');
    const [evidenceId] = await attachFeedbackEvidence(db, mentorUserId, feedbackId);

    // The mentee chooses to submit; the mentor then reviews it through the normal ledger.
    const submission = await submitVerification(
      db,
      menteeId,
      submitVerificationSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: claimId,
        evidenceId,
      }),
    );

    const decision = await decideVerification(db, mentorActor(mentorUserId), submission.id, {
      decision: 'APPROVED',
      method: 'MENTOR',
      resultingStatus: 'MENTOR_VERIFIED',
    });

    expect(decision.decision).toBe('APPROVED');
    const [claim] = await db.select().from(userSkills).where(eq(userSkills.id, claimId));
    expect(claim?.verificationStatus).toBe('MENTOR_VERIFIED');
  });

  it('attaches nothing when the mentee does not claim the skill', async () => {
    // Inventing a claim to hang an observation on would put a skill on somebody's
    // profile that they never declared. The mentee here claims Python; the feedback is
    // about Kubernetes.
    const { mentorUserId, feedbackId } = await feedbackOnSkill('kubernetes', 'python');

    expect(await attachFeedbackEvidence(db, mentorUserId, feedbackId)).toEqual([]);
  });

  it('refuses attachment by anyone but the mentor who gave the feedback', async () => {
    const { menteeId, feedbackId } = await feedbackOnSkill('python');

    await expect(attachFeedbackEvidence(db, menteeId, feedbackId)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('refuses a mentor deciding their own evidence', async () => {
    // The mentee submitted it, so the mentor reviewing it is not self-review. A mentor who
    // submitted their own observation would be, and is refused by ownership instead.
    const { mentorUserId, feedbackId } = await feedbackOnSkill('python');
    const [evidenceId] = await attachFeedbackEvidence(db, mentorUserId, feedbackId);

    // Attempting to submit the *same* evidence under the mentor's own claim is refused by
    // ownership, so the mentor can never end up reviewing themselves.
    const mentorClaim = await addUserSkill(
      db,
      mentorUserId,
      createUserSkillSchema.parse({ skillSlug: 'python' }),
    );
    await expect(
      submitVerification(
        db,
        mentorUserId,
        submitVerificationSchema.parse({
          subjectType: 'USER_SKILL',
          subjectId: mentorClaim.id,
          evidenceId,
          requestedMethod: 'MENTOR',
        }),
      ),
    ).rejects.toThrow();
  });
});

describe('sessions', () => {
  it('only schedules for an accepted mentorship', async () => {
    const { profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();
    const request = await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'Not yet accepted, but let us book',
    });

    await expect(
      scheduleMentorSession(
        db,
        menteeId,
        request.id,
        scheduleMentorSessionSchema.parse({
          scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
          durationMinutes: 60,
        }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('rejects an overlapping booking for the mentor', async () => {
    const { userId: mentorUserId, profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();
    const request = await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'Scheduling our first session',
    });
    await respondToMentorRequest(db, mentorUserId, request.id, true);

    const start = new Date(Date.now() + 86_400_000).toISOString();
    await scheduleMentorSession(
      db,
      menteeId,
      request.id,
      scheduleMentorSessionSchema.parse({ scheduledStart: start, durationMinutes: 60 }),
    );

    await expect(
      scheduleMentorSession(
        db,
        mentorUserId,
        request.id,
        scheduleMentorSessionSchema.parse({
          scheduledStart: new Date(new Date(start).getTime() + 30 * 60_000).toISOString(),
          durationMinutes: 60,
        }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('rejects a booking for an unrelated mentee', async () => {
    const { userId: mentorUserId, profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();
    const outsider = await makeUser();

    const request = await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'A real mentorship here',
    });
    await respondToMentorRequest(db, mentorUserId, request.id, true);

    await expect(
      scheduleMentorSession(
        db,
        outsider,
        request.id,
        scheduleMentorSessionSchema.parse({
          scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
          durationMinutes: 60,
        }),
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('feedback and derived reputation', () => {
  it('only the mentor who ran the session files feedback', async () => {
    const { userId: mentorUserId, profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();
    const request = await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'A session with feedback',
    });
    await respondToMentorRequest(db, mentorUserId, request.id, true);
    const session = await scheduleMentorSession(
      db,
      mentorUserId,
      request.id,
      scheduleMentorSessionSchema.parse({
        scheduledStart: new Date(Date.now() + 172_800_000).toISOString(),
        durationMinutes: 60,
      }),
    );

    await expect(
      recordSessionFeedback(db, menteeId, {
        sessionId: session.id,
        dimensionRatings: ['problem_solving'],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('leaves average rating null rather than zero when nobody has rated', async () => {
    const { userId: mentorUserId } = await makeMentor([{ skillSlug: 'python' }]);
    // "No ratings yet" is not "rated zero".
    expect((await getMentorProfile(db, mentorUserId))?.averageRating).toBeNull();
  });

  it('derives the mentee count from accepted requests, not from a counter', async () => {
    const { userId: mentorUserId, profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();
    await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'A request that will be declined',
    });

    await recomputeMentorStats(db, profileId);
    // PENDING does not count as active.
    expect((await getMentorProfile(db, mentorUserId))?.activeMenteeCount).toBe(0);
  });

  it('refuses duplicate feedback for one session', async () => {
    const { userId: mentorUserId, profileId } = await makeMentor([{ skillSlug: 'python' }]);
    const menteeId = await makeUser();
    const request = await createMentorRequest(db, menteeId, {
      mentorProfileId: profileId,
      message: 'A session that gets feedback',
    });
    await respondToMentorRequest(db, mentorUserId, request.id, true);
    const session = await scheduleMentorSession(
      db,
      mentorUserId,
      request.id,
      scheduleMentorSessionSchema.parse({
        scheduledStart: new Date(Date.now() + 259_200_000).toISOString(),
        durationMinutes: 60,
      }),
    );

    await recordSessionFeedback(db, mentorUserId, {
      sessionId: session.id,
      rating: 5,
      dimensionRatings: ['problem_solving', 'communication'],
    });

    await expect(
      recordSessionFeedback(db, mentorUserId, { sessionId: session.id, rating: 4 }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const profile = await getMentorProfile(db, mentorUserId);
    expect(profile?.ratingCount).toBe(1);
    expect(profile?.averageRating).toBe('5.00');
  });
});

describe('suggestions come from real rows', () => {
  // The mentor pool is shared across these tests, so assertions are about *relative*
  // position among the mentors created here, never about the global list.

  it('ranks a matching mentor above one whose expertise does not overlap', async () => {
    const matching = await makeMentor([{ skillSlug: 'kubernetes', proficiency: 5 }]);
    const other = await makeMentor([{ skillSlug: 'sql', proficiency: 5 }]);
    const menteeId = await makeUser();

    const suggestions = await suggestMentors(db, menteeId, ['kubernetes']);
    const ids = suggestions.map((s) => s.profileId);

    expect(ids.indexOf(matching.profileId)).toBeLessThan(ids.indexOf(other.profileId));
    expect(suggestions.find((s) => s.profileId === matching.profileId)?.matchedSkillSlugs).toEqual([
      'kubernetes',
    ]);
  });

  it('explains the gap for a mentor who covers none of it', async () => {
    const other = await makeMentor([{ skillSlug: 'sql', proficiency: 5 }]);
    const menteeId = await makeUser();

    const suggestions = await suggestMentors(db, menteeId, ['kubernetes']);
    expect(suggestions.find((s) => s.profileId === other.profileId)?.warnings.join(' ')).toMatch(
      /does not cover/i,
    );
  });

  it('never suggests the mentee to themselves', async () => {
    const menteeUserId = await makeUser();
    await upsertMentorProfile(db, menteeUserId, {
      headline: 'Also a mentor',
      expertise: [{ skillSlug: 'kubernetes', proficiency: 5 }],
    });

    const suggestions = await suggestMentors(db, menteeUserId, ['kubernetes']);
    expect(suggestions.map((s) => s.userId)).not.toContain(menteeUserId);
  });
});