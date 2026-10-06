import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { roleCapabilities, roles, userRoles } from '@/server/db/schema/identity';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import {
  archiveThread,
  closeThread,
  createThread,
  getThread,
  listParticipants,
  listThreads,
  postMessage,
  removeMessage,
} from '@/server/modules/messaging/service';
import { listNotifications } from '@/server/modules/notifications/service';
import { NOTIFICATION_KEYS } from '@/server/modules/notifications/keys';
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
      email: `msg-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Messenger ${randomUUID().slice(0, 4)}`,
      handle: `m${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

/**
 * A user holding `moderation:manage`, via a dedicated role.
 *
 * Capabilities attach to roles rather than to people, so there is no way to grant this to
 * one user without granting it to every user who shares their role. A dedicated
 * `MODERATOR` role is what a deployment would create, and it is also what keeps the refusal
 * test below meaningful.
 */
async function makeModerator(): Promise<string> {
  const userId = await makeUser();

  const existing = await db
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.code, 'MODERATOR'))
    .limit(1);
  let roleId = existing[0]?.id;
  if (!roleId) {
    const [role] = await db
      .insert(roles)
      .values({ code: 'MODERATOR', label: 'Message Moderator' })
      .returning();
    roleId = role!.id;
    await db
      .insert(roleCapabilities)
      .values({ roleId: role!.id, capability: 'moderation:manage' });
  }

  await db.insert(userRoles).values({ userId, roleId }).onConflictDoNothing();
  return userId;
}

const listOpts = { limit: 50, offset: 0 };

describe('a thread is a closed circle', () => {
  it('hides the thread entirely from a non-participant', async () => {
    const [a, b, stranger] = [await makeUser(), await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, {
      participantIds: [b],
      subject: 'Private conversation',
      initialMessage: 'This is between us two.',
    });

    // 404, not 403. A 403 confirms the conversation exists, and the point of a closed
    // circle is that an outsider learns nothing — not even that it is happening.
    await expect(getThread(db, stranger, threadId, listOpts)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(postMessage(db, stranger, threadId, 'Butting in')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect((await listThreads(db, stranger, listOpts)).total).toBe(0);
  });

  it('hides thread existence from the list rather than listing it disabled', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await createThread(db, a, { participantIds: [b], subject: 'Quietly' });

    const mine = await listThreads(db, a, listOpts);
    expect(mine.total).toBe(1);
    expect(mine.rows[0]?.subject).toBe('Quietly');
  });

  it('refuses a thread with only one participant', async () => {
    const a = await makeUser();
    await expect(createThread(db, a, { participantIds: [] })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('deduplicates participants rather than failing on the primary key', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    // A duplicate would otherwise surface to the caller as a 500.
    const threadId = await createThread(db, a, {
      participantIds: [b, b, a],
      initialMessage: 'Hello.',
    });
    expect((await listParticipants(db, a, threadId)).length).toBe(2);
  });
});

describe('messages', () => {
  it('notifies recipients but not the sender', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });

    // `b` is the sender here, so `a` is the recipient.
    await postMessage(db, b, threadId, 'Thanks for the reply.');

    expect((await listNotifications(db, a, listOpts)).total).toBe(1);
    // A sender's own unread counter must not be bumped by their own message.
    expect((await listNotifications(db, b, listOpts)).total).toBe(0);
  });

  it('notifies twice when the same person sends twice', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });

    await postMessage(db, a, threadId, 'First message.');
    await postMessage(db, a, threadId, 'Second message.');

    // Per-message dedupe keys. A shared key would collapse these into one and the
    // recipient would never hear the second.
    expect((await listNotifications(db, b, listOpts)).total).toBe(2);
    expect((await listNotifications(db, a, listOpts)).total).toBe(0);
  });

  it('notifies each side once for one message each way', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });

    await postMessage(db, a, threadId, 'First message.');
    await postMessage(db, b, threadId, 'Second message.');

    expect((await listNotifications(db, b, listOpts)).total).toBe(1);
    expect((await listNotifications(db, a, listOpts)).total).toBe(1);
  });

  it('counts unread until the thread is read', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    await postMessage(db, a, threadId, 'Something to read.');

    const before = await listThreads(db, b, listOpts);
    expect(before.rows[0]?.unreadCount).toBe(1);

    await getThread(db, b, threadId, listOpts);
    const after = await listThreads(db, b, listOpts);
    expect(after.rows[0]?.unreadCount).toBe(0);
  });

  it('refuses new messages in a closed thread', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    await closeThread(db, a, threadId);

    // A mentorship that ended or a resolved support case should not keep accumulating
    // replies nobody will read.
    await expect(postMessage(db, b, threadId, 'One more thing?')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('does not let a non-participant close a thread', async () => {
    const [a, b, stranger] = [await makeUser(), await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    await expect(closeThread(db, stranger, threadId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('archives per participant, not for everyone', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });

    await archiveThread(db, a, threadId);
    expect((await listThreads(db, a, listOpts)).total).toBe(0);
    // Archiving hides it for you without deleting it for anybody else.
    expect((await listThreads(db, b, listOpts)).total).toBe(1);
    expect((await listThreads(db, a, { ...listOpts, includeArchived: true })).total).toBe(1);
  });

  it('returns messages oldest first', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    await postMessage(db, a, threadId, 'One');
    await postMessage(db, a, threadId, 'Two');

    const thread = await getThread(db, a, threadId, listOpts);
    expect(thread.messages.map((m) => m.body)).toEqual(['One', 'Two']);
    expect(thread.total).toBe(2);
  });
});

describe('moderation', () => {
  it('refuses a user who does not hold moderation:manage', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    const message = await postMessage(db, b, threadId, 'Something inappropriate');

    // Including the campaign/thread author. If a participant could moderate their own
    // conversation they would never have to be reported, and the report queue would only
    // ever see disputes.
    for (const candidate of [a, b, await makeUser()]) {
      await expect(
        removeMessage(db, candidate, message.id, 'Trying it on'),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }

    const after = await getThread(db, a, threadId, listOpts);
    expect(after.messages).toHaveLength(1);
    expect(after.messages[0]?.isRemoved).toBe(false);
  });

  it('hides the body but keeps the row', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    const message = await postMessage(db, b, threadId, 'Something inappropriate');

    const moderator = await makeModerator();
    const removed = await removeMessage(db, moderator, message.id, 'Breaks the rules');

    const thread = await getThread(db, a, threadId, listOpts);
    const row = thread.messages.find((m) => m.id === message.id);
    // The row survives so the thread reads as "removed by a moderator". Silently
    // dropping content makes every participant wonder whether the system lost their
    // message or somebody was hidden from them.
    expect(row).toBeDefined();
    expect(row?.isRemoved).toBe(true);
    expect(row?.removedReason).toBe('Breaks the rules');
    expect(row?.removedBy).toBe(moderator);
    expect(removed.isRemoved).toBe(true);
  });

  it('does not let a moderator read the thread they are moderating', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    await postMessage(db, b, threadId, 'Private business');

    const moderator = await makeModerator();
    // Deleting from every conversation on the platform should not also mean reading every
    // conversation on the platform. Otherwise moderation quietly becomes surveillance.
    await expect(getThread(db, moderator, threadId, listOpts)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('refuses to remove twice', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    const message = await postMessage(db, b, threadId, 'Once');
    const moderator = await makeModerator();

    await removeMessage(db, moderator, message.id, 'First');
    await expect(removeMessage(db, moderator, message.id, 'Second')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('returns 404 for a message that does not exist', async () => {
    await expect(
      removeMessage(db, await makeModerator(), randomUUID(), 'Nothing to remove'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('notification keys', () => {
  it('uses the message key for thread creation and replies', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, {
      participantIds: [b],
      subject: 'A subject',
      initialMessage: 'Opening message',
    });
    await postMessage(db, b, threadId, 'A reply');

    const creatorInbox = (await listNotifications(db, a, listOpts)).rows;
    const inviteeInbox = (await listNotifications(db, b, listOpts)).rows;
    // `a` created the thread (so no self-notification) and received `b`'s reply.
    expect(creatorInbox.map((r) => r.key)).toEqual([NOTIFICATION_KEYS.MESSAGE_RECEIVED]);
    // `b` was invited by the thread's opening message.
    expect(inviteeInbox.map((r) => r.key)).toEqual([NOTIFICATION_KEYS.MESSAGE_RECEIVED]);
  });
});