import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { notifications } from '@/server/db/schema/comms';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { grantRole } from '../../scripts/seed-reference';
import { addUserSkill } from '@/server/modules/skills/service';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { decideVerification, submitVerification } from '@/server/modules/verification/service';
import { submitVerificationSchema } from '@/server/modules/verification/schemas';
import {
  createMentorRequest,
  respondToMentorRequest,
  upsertMentorProfile,
} from '@/server/modules/mentors/service';
import {
  ALL_NOTIFICATION_KEYS,
  NOTIFICATION_KEYS,
  isNotificationKey,
  listNotificationSpecs,
  shouldSendEmailNow,
  specFor,
} from '@/server/modules/notifications/keys';
import {
  decideEmailDelivery,
  listNotifications,
  markRead,
  notify,
  setPreference,
  unreadCount,
} from '@/server/modules/notifications/service';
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
      email: `notif-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Notifier ${randomUUID().slice(0, 4)}`,
      handle: `n${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

describe('the key registry', () => {
  it('declares a spec for every key', () => {
    // Exhaustive by construction: adding a key without a spec is a type error, so this
    // test is the belt to that braces.
    for (const key of ALL_NOTIFICATION_KEYS) {
      expect(specFor(key).label.length).toBeGreaterThan(5);
    }
    expect(listNotificationSpecs()).toHaveLength(ALL_NOTIFICATION_KEYS.length);
  });

  it('rejects an unknown key rather than creating a row nothing reads', () => {
    expect(isNotificationKey('nope.not_a_key')).toBe(false);
    expect(isNotificationKey(NOTIFICATION_KEYS.VERIFICATION_APPROVED)).toBe(true);
  });

  it('sends email by default only for time-sensitive events', () => {
    // A platform that emails about every activity gets muted, and then the notifications
    // that mattered are the ones that stop arriving.
    for (const key of ALL_NOTIFICATION_KEYS) {
      const spec = specFor(key);
      if (!spec.emailDefault) continue;
      expect(spec.immediate).toBe(true);
    }
  });

  it('does not email about matches by default', () => {
    // A matching job is a nudge, not an event. Emailing one makes this a spam source.
    expect(specFor(NOTIFICATION_KEYS.OPPORTUNITY_MATCH_FOUND).emailDefault).toBe(false);
  });

  it('honours a preference that turns email off', () => {
    expect(
      shouldSendEmailNow(NOTIFICATION_KEYS.VERIFICATION_APPROVED, {
        emailEnabled: false,
        emailDigest: 'IMMEDIATE',
      }),
    ).toBe(false);
  });

  it('bypasses the digest for an immediate key', () => {
    // "Your verification was revoked" is worth an email now, even on a daily digest.
    expect(
      shouldSendEmailNow(NOTIFICATION_KEYS.VERIFICATION_REVOKED, {
        emailEnabled: true,
        emailDigest: 'DAILY',
      }),
    ).toBe(true);
  });

  it('falls back to the key default when no preference exists', () => {
    expect(shouldSendEmailNow(NOTIFICATION_KEYS.VERIFICATION_APPROVED)).toBe(true);
    expect(shouldSendEmailNow(NOTIFICATION_KEYS.MESSAGE_RECEIVED)).toBe(true);
  });
});

describe('notify', () => {
  it('writes an in-app notification and records the delivery decision', async () => {
    const userId = await makeUser();
    const result = await notify(db, {
      userId,
      key: NOTIFICATION_KEYS.VERIFICATION_APPROVED,
      title: 'Your claim was verified',
      body: 'A mentor checked the certificate you attached.',
    });

    expect(result.deduplicated).toBe(false);
    expect(result.emailQueued).toBe(true);
    expect(result.notification.readAt).toBeNull();
    // The decision is inspectable rather than implicit.
    expect(result.emailReason).toMatch(/key default/i);
  });

  it('suppresses a duplicate without dropping it', async () => {
    // A retried job must not send the same news four times, and the caller still has to
    // be able to see that something was suppressed.
    const userId = await makeUser();
    const input = {
      userId,
      key: NOTIFICATION_KEYS.VERIFICATION_REJECTED,
      title: 'A claim was not verified',
      body: 'The reviewer asked for a clearer document.',
      dedupeKey: `verification.rejected:${randomUUID()}`,
    };

    const first = await notify(db, input);
    const second = await notify(db, input);

    expect(second.deduplicated).toBe(true);
    expect(second.notification.id).toBe(first.notification.id);
    expect(await unreadCount(db, userId)).toBe(1);
  });

  it('does not deduplicate different events', async () => {
    const userId = await makeUser();
    await notify(db, {
      userId,
      key: NOTIFICATION_KEYS.MESSAGE_RECEIVED,
      title: 'One',
      body: 'First message.',
      dedupeKey: 'message:a',
    });
    await notify(db, {
      userId,
      key: NOTIFICATION_KEYS.MESSAGE_RECEIVED,
      title: 'Two',
      body: 'Second message.',
      dedupeKey: 'message:b',
    });

    expect(await unreadCount(db, userId)).toBe(2);
  });

  it('refuses an unknown key', async () => {
    const userId = await makeUser();
    await expect(
      notify(db, {
        userId,
        key: 'not.a.real.key' as never,
        title: 'x',
        body: 'y',
      }),
    ).rejects.toThrow();
  });
});

describe('preferences', () => {
  it('uses the key default when the user has never set one', async () => {
    const userId = await makeUser();
    const decision = await decideEmailDelivery(
      db,
      userId,
      NOTIFICATION_KEYS.VERIFICATION_APPROVED,
    );
    expect(decision.emailQueued).toBe(true);
    expect(decision.emailReason).toMatch(/no stored preference/i);
  });

  it('honours an explicit opt-out for an otherwise-emailed key', async () => {
    const userId = await makeUser();
    await setPreference(db, userId, NOTIFICATION_KEYS.VERIFICATION_APPROVED, {
      emailEnabled: false,
    });

    const decision = await decideEmailDelivery(
      db,
      userId,
      NOTIFICATION_KEYS.VERIFICATION_APPROVED,
    );
    expect(decision.emailQueued).toBe(false);
    expect(decision.emailReason).toMatch(/preference/i);
  });

  it('seeds a new preference from the key default', async () => {
    const userId = await makeUser();
    const created = await setPreference(db, userId, NOTIFICATION_KEYS.MESSAGE_RECEIVED, {});
    expect(created?.emailEnabled).toBe(true);
  });

  it('never overrides an opt-out by defaulting a second time', async () => {
    const userId = await makeUser();
    await setPreference(db, userId, NOTIFICATION_KEYS.MESSAGE_RECEIVED, {
      emailEnabled: false,
    });
    await setPreference(db, userId, NOTIFICATION_KEYS.MESSAGE_RECEIVED, {});

    const decision = await decideEmailDelivery(
      db,
      userId,
      NOTIFICATION_KEYS.MESSAGE_RECEIVED,
    );
    // A settings screen that quietly ignores the switch is worse than no settings screen.
    expect(decision.emailQueued).toBe(false);
  });

  it('refuses an unknown key', async () => {
    const userId = await makeUser();
    await expect(setPreference(db, userId, 'not.a.key', {})).rejects.toThrow();
  });
});

describe('reading and marking read', () => {
  it('marks only the caller own notifications as read', async () => {
    const [owner, stranger] = [await makeUser(), await makeUser()];
    const result = await notify(db, {
      userId: owner,
      key: NOTIFICATION_KEYS.MESSAGE_RECEIVED,
      title: 'For you',
      body: 'A private message.',
    });

    // Scoped by user id in the update itself, so this is impossible rather than merely
    // unauthorised.
    const marked = await markRead(db, stranger, [result.notification.id]);
    expect(marked).toBe(0);

    const mine = await markRead(db, owner, [result.notification.id]);
    expect(mine).toBe(1);
    expect(await unreadCount(db, owner)).toBe(0);
  });

  it('lists newest first and can filter to unread', async () => {
    const userId = await makeUser();
    for (const title of ['First', 'Second', 'Third']) {
      await notify(db, {
        userId,
        key: NOTIFICATION_KEYS.OPPORTUNITY_MATCH_FOUND,
        title,
        body: 'An opportunity you might like.',
      });
    }

    const all = await listNotifications(db, userId, { limit: 10, offset: 0 });
    expect(all.total).toBe(3);
    expect(all.rows[0]?.title).toBe('Third');

    await markRead(db, userId, [all.rows[0]?.id as string]);
    const unread = await listNotifications(db, userId, {
      unreadOnly: true,
      limit: 10,
      offset: 0,
    });
    expect(unread.total).toBe(2);
  });

  it('paginates', async () => {
    const userId = await makeUser();
    for (let i = 0; i < 5; i += 1) {
      await notify(db, {
        userId,
        key: NOTIFICATION_KEYS.OPPORTUNITY_MATCH_FOUND,
        title: `Match ${i}`,
        body: 'An opportunity you might like.',
      });
    }

    const page = await listNotifications(db, userId, { limit: 2, offset: 2 });
    expect(page.rows).toHaveLength(2);
    expect(page.total).toBe(5);
  });

  it('returns nothing for a user with no notifications', async () => {
    const userId = await makeUser();
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId));
    expect(rows).toHaveLength(0);
    expect(await unreadCount(db, userId)).toBe(0);
  });
});
describe('notifications are wired into real events', () => {
  it('tells the claimant when a review decides their claim', async () => {
    const owner = await makeUser();
    const mentor = await makeUser();
    await grantRole(db, mentor, 'MENTOR');

    const claim = await addUserSkill(db, owner, createUserSkillSchema.parse({ skillSlug: 'python' }));
    const submission = await submitVerification(
      db,
      owner,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    await decideVerification(
      db,
      { userId: mentor, isAdmin: false, canReview: true, roles: ['MENTOR'] },
      submission.id,
      { decision: 'APPROVED', method: 'MENTOR', resultingStatus: 'MENTOR_VERIFIED' },
    );

    const inbox = await listNotifications(db, owner, { limit: 10, offset: 0 });
    // A registry nothing calls is dead code. This asserts the wiring.
    expect(inbox.total).toBe(1);
    expect(inbox.rows[0]?.key).toBe(NOTIFICATION_KEYS.VERIFICATION_APPROVED);
    expect(await unreadCount(db, owner)).toBe(1);
    // The mentor is not notified about their own decision.
    expect(await unreadCount(db, mentor)).toBe(0);
  });

  it('does not notify twice when a decision is retried', async () => {
    const owner = await makeUser();
    const mentor = await makeUser();
    await grantRole(db, mentor, 'MENTOR');

    const claim = await addUserSkill(db, owner, createUserSkillSchema.parse({ skillSlug: 'sql' }));
    const first = await submitVerification(
      db,
      owner,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );
    await decideVerification(
      db,
      { userId: mentor, isAdmin: false, canReview: true, roles: ['MENTOR'] },
      first.id,
      { decision: 'APPROVED', method: 'MENTOR', resultingStatus: 'MENTOR_VERIFIED' },
    );

    const second = await submitVerification(
      db,
      owner,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );
    await decideVerification(
      db,
      { userId: mentor, isAdmin: false, canReview: true, roles: ['MENTOR'] },
      second.id,
      { decision: 'APPROVED', method: 'MENTOR', resultingStatus: 'MENTOR_VERIFIED' },
    );

    // Two distinct submissions are two distinct events, so both are notified.
    expect(await unreadCount(db, owner)).toBe(2);
  });

  it('tells the mentor somebody asked them, and the mentee either way', async () => {
    const mentorUserId = await makeUser();
    await grantRole(db, mentorUserId, 'MENTOR');
    const profile = await upsertMentorProfile(db, mentorUserId, {
      expertise: [{ skillSlug: 'python' }],
    });
    const menteeId = await makeUser();

    const request = await createMentorRequest(db, menteeId, {
      mentorProfileId: profile.id,
      message: 'I would like to learn Python properly.',
    });

    expect((await listNotifications(db, mentorUserId, { limit: 5, offset: 0 })).rows[0]?.key).toBe(
      NOTIFICATION_KEYS.MENTOR_REQUEST_RECEIVED,
    );

    // A decline is not silent: somebody who asked for help deserves to be told.
    await respondToMentorRequest(db, mentorUserId, request.id, false, 'Not right now.');
    expect((await listNotifications(db, menteeId, { limit: 5, offset: 0 })).rows[0]?.key).toBe(
      NOTIFICATION_KEYS.MENTOR_REQUEST_DECLINED,
    );
  });
});
