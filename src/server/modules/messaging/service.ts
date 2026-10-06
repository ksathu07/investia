import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  messageThreadParticipants,
  messageThreads,
  messages,
} from '../../db/schema/comms';
import { AppError } from '../../lib/errors';
import { loadAuthorization } from '../../auth/policy';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import { NOTIFICATION_KEYS } from '../notifications/keys';
import { notifyQuietly } from '../notifications/service';

/**
 * Messaging.
 *
 * The rule that shapes this module: **a thread is a closed circle.** Reading and posting
 * require participation, and the check happens in the query rather than after a fetch — so
 * a non-participant cannot even confirm a thread exists.
 *
 * Moderation is the one exception, and it is scoped differently on purpose: a moderator
 * needs `moderation:manage`, not participation, and deliberately does *not* gain read
 * access to threads they are not in.
 *
 * That means every read filters on a join through `message_thread_participants`, and every
 * non-404 about a thread somebody is not in is a leak. A `403` here would confirm the
 * thread is real; `404` does not, and that is the difference between privacy and a
 * directory of who is talking to whom.
 *
 * A third rule: **a removed message is still there.** `isRemoved` hides the body and
 * keeps the row, so a thread reads as "removed by a moderator" rather than silently losing
 * a message. Silently dropping content makes every participant wonder whether the system
 * lost their message or somebody was hidden from them.
 */

export interface ThreadSummary {
  id: string;
  kind: string;
  subject: string | null;
  contextType: string | null;
  contextId: string | null;
  lastMessageAt: Date | null;
  isClosed: boolean;
  unreadCount: number;
  participantCount: number;
  lastPreview: string | null;
}

/** Threads the caller participates in, with unread counts and a preview. */
export async function listThreads(
  db: Db,
  userId: string,
  query: { limit: number; offset: number; includeArchived?: boolean },
): Promise<{ rows: ThreadSummary[]; total: number }> {
  const participation = and(
    eq(messageThreadParticipants.userId, userId),
    ...(query.includeArchived ? [] : [isNull(messageThreadParticipants.archivedAt)]),
  );

  const [rows, totals] = await Promise.all([
    db
      .select({
        id: messageThreads.id,
        kind: messageThreads.kind,
        subject: messageThreads.subject,
        contextType: messageThreads.contextType,
        contextId: messageThreads.contextId,
        lastMessageAt: messageThreads.lastMessageAt,
        isClosed: messageThreads.isClosed,
        unreadCount: sql<number>`(
          select count(*)::int from ${messages}
          where ${messages.threadId} = ${messageThreads.id}
            and ${messages.senderId} <> ${userId}
            and ${messages.createdAt} > coalesce((
              select ${messageThreadParticipants.lastReadAt} from ${messageThreadParticipants}
              where ${messageThreadParticipants.threadId} = ${messageThreads.id}
                and ${messageThreadParticipants.userId} = ${userId}
            ), 'epoch'::timestamptz)
        )`,
        participantCount: sql<number>`(
          select count(*)::int from ${messageThreadParticipants}
          where ${messageThreadParticipants.threadId} = ${messageThreads.id}
        )`,
        lastPreview: sql<string | null>`(
          select ${messages.body} from ${messages}
          where ${messages.threadId} = ${messageThreads.id}
          order by ${messages.createdAt} desc limit 1
        )`,
      })
      .from(messageThreadParticipants)
      .innerJoin(messageThreads, eq(messageThreads.id, messageThreadParticipants.threadId))
      .where(participation)
      .orderBy(desc(sql`coalesce(${messageThreads.lastMessageAt}, ${messageThreads.createdAt})`))
      .limit(query.limit)
      .offset(query.offset),

    db
      .select({ count: sql<number>`count(*)::int` })
      .from(messageThreadParticipants)
      .where(participation),
  ]);

  return { rows, total: Number(totals[0]?.count ?? 0) };
}

export interface CreateThreadInput {
  kind?: 'DIRECT' | 'MENTORSHIP' | 'SUPPORT' | 'PROJECT';
  subject?: string | null;
  contextType?: string | null;
  contextId?: string | null;
  participantIds: string[];
  initialMessage?: string;
}

/**
 * Start a thread.
 *
 * The creator is always a participant — a thread you cannot see is not something anybody
 * should be able to create. Participants are deduplicated, because the primary key would
 * reject a duplicate and the caller would learn about it as a 500.
 */
export async function createThread(
  db: Db,
  creatorId: string,
  input: CreateThreadInput,
): Promise<string> {
  const participants = [...new Set([creatorId, ...input.participantIds])];

  if (participants.length < 2) {
    throw AppError.validation('A thread needs at least two participants');
  }

  const now = new Date();
  const threadId = await db.transaction(async (tx) => {
    const [thread] = await tx
      .insert(messageThreads)
      .values({
        kind: input.kind ?? 'DIRECT',
        subject: input.subject ?? null,
        contextType: input.contextType ?? null,
        contextId: input.contextId ?? null,
        lastMessageAt: input.initialMessage ? now : null,
      })
      .returning();

    if (!thread) throw AppError.internal('Failed to create thread');

    await tx
      .insert(messageThreadParticipants)
      .values(participants.map((userId) => ({ threadId: thread.id, userId, joinedAt: now })));

    if (input.initialMessage) {
      await tx.insert(messages).values({
        threadId: thread.id,
        senderId: creatorId,
        body: input.initialMessage,
      });
    }

    return thread.id;
  });

  // Everyone else hears about it — but only when there is something to hear. A thread
  // created with no message is a draft conversation, and notifying somebody about an
  // empty inbox item is noise they will learn to ignore.
  //
  // Keyed per participant, so two participants created in one transaction cannot collide
  // on a single dedupe key.
  if (input.initialMessage) {
    for (const participantId of participants) {
      if (participantId === creatorId) continue;
      await notifyQuietly(db, {
        userId: participantId,
        key: NOTIFICATION_KEYS.MESSAGE_RECEIVED,
        title: input.subject ?? 'You have a new conversation',
        body: input.initialMessage.slice(0, 200),
        dedupeKey: `thread.created:${threadId}:${participantId}`,
        actionUrl: `/messages/${threadId}`,
      });
    }
  }

  return threadId;
}

/**
 * Read a thread, or `404` if the caller is not a participant.
 *
 * Reading marks the thread read for the caller, which is what makes the unread count
 * mean anything.
 */
export async function getThread(
  db: Db,
  userId: string,
  threadId: string,
  query: { limit: number; offset: number },
) {
  const participation = await assertParticipant(db, userId, threadId);

  const [thread] = await db
    .select()
    .from(messageThreads)
    .where(eq(messageThreads.id, threadId))
    .limit(1);

  if (!thread) throw AppError.notFound('Conversation');

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(eq(messages.threadId, threadId))
      .orderBy(asc(messages.createdAt))
      .limit(query.limit)
      .offset(query.offset),
    db.select({ count: sql<number>`count(*)::int` }).from(messages).where(eq(messages.threadId, threadId)),
  ]);

  // Marked on read, so "unread" tracks engagement rather than a separate click.
  await db
    .update(messageThreadParticipants)
    .set({ lastReadAt: new Date() })
    .where(
      and(
        eq(messageThreadParticipants.threadId, threadId),
        eq(messageThreadParticipants.userId, userId),
      ),
    );

  return {
    thread,
    messages: rows,
    total: Number(totals[0]?.count ?? 0),
    lastReadAt: participation.lastReadAt,
  };
}

/**
 * Post to a thread.
 *
 * A closed thread refuses new messages: a mentorship that ended, or a support case that
 * was resolved, should not keep accumulating replies nobody will read.
 */
export async function postMessage(db: Db, userId: string, threadId: string, body: string) {
  const [thread] = await db
    .select()
    .from(messageThreads)
    .where(eq(messageThreads.id, threadId))
    .limit(1);

  if (!thread) throw AppError.notFound('Conversation');
  await assertParticipant(db, userId, threadId);

  if (thread.isClosed) {
    throw AppError.conflict('This conversation is closed');
  }

  const now = new Date();
  const [row] = await db
    .insert(messages)
    .values({ threadId, senderId: userId, body })
    .returning();

  if (!row) throw AppError.internal('Failed to send message');

  await db
    .update(messageThreads)
    .set({ lastMessageAt: now, updatedAt: now })
    .where(eq(messageThreads.id, threadId));

  // The sender's own unread counter must not be bumped by their own message.
  const recipients = await db
    .select({ userId: messageThreadParticipants.userId })
    .from(messageThreadParticipants)
    .where(
      and(
        eq(messageThreadParticipants.threadId, threadId),
        ne(messageThreadParticipants.userId, userId),
      ),
    );

  for (const recipient of recipients) {
    await notifyQuietly(db, {
      userId: recipient.userId,
      key: NOTIFICATION_KEYS.MESSAGE_RECEIVED,
      title: thread.subject ?? `New message from ${userId.slice(0, 8)}`,
      body: body.slice(0, 200),
      // Per recipient per message: two messages in a row must both notify.
      dedupeKey: `message.sent:${row.id}:${recipient.userId}`,
      actionUrl: `/messages/${threadId}`,
    });
  }

  return row;
}

/**
 * Assert the caller participates, or `404`.
 *
 * Deliberately `404` rather than `403`: a `403` confirms the thread exists, and the whole
 * point of a closed circle is that a non-participant learns nothing at all — not even
 * that a conversation is happening.
 */
async function assertParticipant(db: Db, userId: string, threadId: string) {
  const [row] = await db
    .select()
    .from(messageThreadParticipants)
    .where(
      and(
        eq(messageThreadParticipants.threadId, threadId),
        eq(messageThreadParticipants.userId, userId),
      ),
    )
    .limit(1);

  if (!row) throw AppError.notFound('Conversation');
  return row;
}

export async function closeThread(db: Db, actorUserId: string, threadId: string) {
  await assertParticipant(db, actorUserId, threadId);
  const [row] = await db
    .update(messageThreads)
    .set({ isClosed: true, updatedAt: new Date() })
    .where(eq(messageThreads.id, threadId))
    .returning();
  if (!row) throw AppError.internal('Failed to close conversation');
  return row;
}

export async function archiveThread(db: Db, userId: string, threadId: string) {
  // Per-participant: archiving hides it for you without deleting it for everyone else.
  await assertParticipant(db, userId, threadId);
  await db
    .update(messageThreadParticipants)
    .set({ archivedAt: new Date() })
    .where(
      and(
        eq(messageThreadParticipants.threadId, threadId),
        eq(messageThreadParticipants.userId, userId),
      ),
    );
}

export async function listParticipants(db: Db, userId: string, threadId: string) {
  await assertParticipant(db, userId, threadId);
  return db
    .select({
      userId: messageThreadParticipants.userId,
      joinedAt: messageThreadParticipants.joinedAt,
      lastReadAt: messageThreadParticipants.lastReadAt,
    })
    .from(messageThreadParticipants)
    .where(eq(messageThreadParticipants.threadId, threadId));
}

/**
 * Hide a message body under moderation.
 *
 * The row survives with `isRemoved`, so the thread reads as "removed by a moderator"
 * rather than silently losing a message. Silently dropping content makes every
 * participant wonder whether the system lost their message or somebody was hidden from
 * them, and both suspicions are corrosive.
 *
 * The capability check lives here rather than only on the route. Every other function in
 * this module authorizes against *participation*, which the thread can answer, so a route
 * guard would be redundant. This one authorizes against a privilege that has nothing to do
 * with the thread, and a moderator who is not a participant must still be refused — so the
 * check has to be here, where the next caller will find it. A route-only guard is one
 * import away from being bypassed; this is not.
 *
 * Moderators are *not* participants, so a removed message is invisible to them in the
 * normal thread view. That is deliberate: granting read access to every thread in the
 * platform to the people who can delete from it would turn moderation into surveillance.
 */
export async function removeMessage(
  db: Db,
  moderatorId: string,
  messageId: string,
  reason: string,
  meta: { requestId?: string | undefined } = {},
) {
  const { capabilities, superuser } = await loadAuthorization(db, moderatorId);
  if (!superuser && !capabilities.has('moderation:manage')) {
    throw AppError.forbidden('Moderation requires the moderation:manage capability');
  }

  const [message] = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
  if (!message) throw AppError.notFound('Message');
  if (message.isRemoved) throw AppError.conflict('This message is already removed');

  const [row] = await db
    .update(messages)
    .set({ isRemoved: true, removedReason: reason, removedBy: moderatorId })
    .where(eq(messages.id, messageId))
    .returning();

  if (!row) throw AppError.internal('Failed to remove message');

  // Moderation is one of the few actions where the audit trail is the whole point: the
  // content is gone and the only remaining evidence that it existed is this row.
  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.MESSAGE_REMOVED,
    actorId: moderatorId,
    requestId: meta.requestId,
    targetType: 'MESSAGE',
    targetId: messageId,
    metadata: { reason, threadId: row.threadId },
  });

  return row;
}
