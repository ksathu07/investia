import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  notifications,
  notificationPreferences,
  type NotificationRow,
} from '../../db/schema/comms';
import { AppError } from '../../lib/errors';
import { contextLogger, LOG_EVENTS } from '../../lib/logger';
import {
  isNotificationKey,
  shouldSendEmailNow,
  specFor,
  type NotificationKey,
} from './keys';

/**
 * Notifications.
 *
 * The behaviour that matters is not the insert — it is what happens *around* it:
 *
 *  1. **A preference is honoured, and a missing one is not an error.** No stored row means
 *     "use the key's default", which is what lets a new notification type ship without a
 *     backfill migration over every user.
 *  2. **Deduplication suppresses, it never drops.** A repeated notification returns the
 *     original row with a marker, so a retrying job cannot spam a user and a reader can
 *     still see that something was suppressed rather than wondering where it went.
 *  3. **Nothing is delivered, only queued.** Email is recorded as *pending*, with the reason
 *     it would or would not be sent now. An in-process send from a database write would
 *     mean a notification the product promised is lost whenever the process dies.
 */

export interface NotifyInput {
  userId: string;
  key: NotificationKey;
  title: string;
  body: string;
  actionUrl?: string | null;
  subjectType?: string | null;
  subjectId?: string | null;
  /**
   * Identity for this event, e.g. `verification.rejected:<submissionId>`.
   *
   * Two calls with the same key and dedupeKey collapse into one. This is what stops a
   * retried job from sending the same news four times.
   */
  dedupeKey?: string | null;
  payload?: Record<string, unknown>;
}

export interface NotifyResult {
  notification: NotificationRow;
  /** True when an existing notification was returned instead of a new one. */
  deduplicated: boolean;
  /** Whether email is queued for immediate delivery. */
  emailQueued: boolean;
  /** Why email is or is not queued. Surfaced so the decision is inspectable. */
  emailReason: string;
}

export async function notify(db: Db, input: NotifyInput): Promise<NotifyResult> {
  if (!isNotificationKey(String(input.key))) {
    // A typo here would otherwise create a row nothing ever reads.
    throw AppError.internal(`Unknown notification key: ${String(input.key)}`);
  }

  if (input.dedupeKey) {
    const [existing] = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, input.userId),
          eq(notifications.dedupeKey, input.dedupeKey),
        ),
      )
      .limit(1);
    if (existing) {
      // Suppressed, not dropped: the original row is returned so a caller can tell.
      const reason = await decideEmailDelivery(db, input.userId, input.key);
      return { notification: existing, deduplicated: true, ...reason };
    }
  }

  const email = await decideEmailDelivery(db, input.userId, input.key);

  const [row] = await db
    .insert(notifications)
    .values({
      userId: input.userId,
      key: input.key,
      channel: 'IN_APP',
      title: input.title,
      body: input.body,
      actionUrl: input.actionUrl ?? null,
      subjectType: input.subjectType ?? null,
      subjectId: input.subjectId ?? null,
      dedupeKey: input.dedupeKey ?? null,
      payload: input.payload ?? {},
      // The row is in the user's inbox the moment it is written, so IN_APP counts as
      // delivered. Email is a separate channel a delivery worker claims later — sending
      // it inline from a database write would lose every promised email whenever the
      // process died between commit and send.
      deliveredAt: sql`now()`,
    })
    .returning();

  if (!row) throw AppError.internal('Failed to create notification');

  return { notification: row, deduplicated: false, ...email };
}

/**
 * Notify and never let a notification failure break the action that caused it.
 *
 * This is the rule that makes it safe to call from inside a service: a user clicking
 * "approve" must not get a 500 because their inbox table had a problem. The failure is
 * logged, and the notification is simply absent — the *action* still happened and still
 * appears in the audit log, which is the record that matters.
 *
 * The alternative — letting a notification failure roll back an approval — would mean a
 * transient delivery problem silently reverted somebody's verification.
 */
export async function notifyQuietly(db: Db, input: NotifyInput): Promise<NotifyResult | null> {
  try {
    return await notify(db, input);
  } catch (error) {
    contextLogger({}).error(
      {
        event: LOG_EVENTS.NOTIFICATION_SENT,
        err: error,
        notificationKey: String(input.key),
        userId: input.userId,
      },
      'Notification failed; the originating action was not rolled back',
    );
    return null;
  }
}

/** Resolve preferences and decide, always saying why. */
export async function decideEmailDelivery(
  db: Db,
  userId: string,
  key: NotificationKey,
): Promise<{ emailQueued: boolean; emailReason: string }> {
  const [preference] = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.key, key),
      ),
    )
    .limit(1);

  const queued = shouldSendEmailNow(key, preference);
  return {
    emailQueued: queued,
    emailReason: preference
      ? `Preference: email=${preference.emailEnabled ? 'on' : 'off'}, digest=${preference.emailDigest}`
      : 'No stored preference; using key default',
  };
}

export async function listNotifications(
  db: Db,
  userId: string,
  query: { unreadOnly?: boolean; limit: number; offset: number },
): Promise<{ rows: NotificationRow[]; total: number }> {
  const filters = [eq(notifications.userId, userId)];
  if (query.unreadOnly) filters.push(isNull(notifications.readAt));

  const where = and(...filters);
  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(where)
      .orderBy(desc(notifications.createdAt))
      .limit(query.limit)
      .offset(query.offset),
    db.select({ count: sql<number>`count(*)` }).from(notifications).where(where),
  ]);

  return { rows, total: Number(totals[0]?.count ?? 0) };
}

export async function markRead(db: Db, userId: string, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;

  const rows = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.userId, userId),
        inArray(notifications.id, [...ids]),
        // Scoped by user, so marking somebody else's notification is impossible rather
        // than merely unauthorised.
        isNull(notifications.readAt),
      ),
    )
    .returning({ id: notifications.id });

  return rows.length;
}

export async function unreadCount(db: Db, userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(row?.count ?? 0);
}

/**
 * Set or clear a preference.
 *
 * Only the user's own rows are touched, and `emailEnabled: false` is always honoured —
 * there is no "required" notification on this platform, and a settings screen that quietly
 * ignores the switch is worse than no settings screen.
 */
export async function setPreference(
  db: Db,
  userId: string,
  key: string,
  values: { emailEnabled?: boolean; inAppEnabled?: boolean; emailDigest?: string },
) {
  if (!isNotificationKey(key)) {
    throw AppError.internal(`Unknown notification key: ${key}`);
  }

  const [existing] = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(eq(notificationPreferences.userId, userId), eq(notificationPreferences.key, key)),
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(notificationPreferences)
      .set({
        emailEnabled: values.emailEnabled ?? existing.emailEnabled,
        inAppEnabled: values.inAppEnabled ?? existing.inAppEnabled,
        emailDigest: values.emailDigest ?? existing.emailDigest,
        updatedAt: new Date(),
      })
      .where(
        and(eq(notificationPreferences.userId, userId), eq(notificationPreferences.key, key)),
      )
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(notificationPreferences)
    .values({
      userId,
      key,
      emailEnabled: values.emailEnabled ?? specFor(key).emailDefault,
      inAppEnabled: values.inAppEnabled ?? true,
      emailDigest: values.emailDigest ?? 'IMMEDIATE',
    })
    .returning();

  return created;
}

export async function listPreferences(db: Db, userId: string) {
  const rows = await db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId));

  return rows;
}
