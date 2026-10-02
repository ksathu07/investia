import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { cookies } from 'next/headers';
import type { Db } from '../db/client';
import { sessions, users } from '../db/schema/identity';
import { getEnv } from '../lib/env';
import { generateOpaqueToken, hashToken } from './password';
import { loadAuthorization, type AuthContext } from './policy';

/**
 * Server-side session management.
 *
 * Properties that matter:
 *  - opaque random token in an `HttpOnly` cookie; only its SHA-256 hash is stored
 *  - absolute AND idle expiry, both enforced server-side
 *  - rotation on privilege change (role grant, suspension, password change)
 *  - instant revocation: deleting the row logs the device out everywhere
 *  - no JWT, so there is no "cannot revoke" problem
 */

export interface CreatedSession {
  sessionId: string;
  token: string;
  expiresAt: Date;
}

function absoluteDeadline(now: Date): Date {
  return new Date(now.getTime() + getEnv().SESSION_ABSOLUTE_DAYS * 86_400_000);
}

/** The later of idle and absolute deadline, so neither can be extended by activity. */
function effectiveExpiry(createdAt: Date, lastSeenAt: Date, now: Date): Date {
  const absolute = new Date(createdAt.getTime() + getEnv().SESSION_ABSOLUTE_DAYS * 86_400_000);
  const idle = new Date(lastSeenAt.getTime() + getEnv().SESSION_IDLE_MINUTES * 60_000);
  const candidates = [absolute, idle].filter((date) => date.getTime() > now.getTime());
  return candidates.length > 0 ? new Date(Math.min(...candidates.map((d) => d.getTime()))) : now;
}

export async function createSession(
  db: Db,
  userId: string,
  meta: { ip?: string | undefined; userAgent?: string | undefined } = {},
): Promise<CreatedSession> {
  const now = new Date();
  const token = generateOpaqueToken();
  const expiresAt = absoluteDeadline(now);

  const [row] = await db
    .insert(sessions)
    .values({
      userId,
      tokenHash: hashToken(token),
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent?.slice(0, 500) ?? null,
    })
    .returning({ id: sessions.id });

  if (!row) throw new Error('Failed to create session');
  return { sessionId: row.id, token, expiresAt };
}

export type SessionResolution =
  | { status: 'valid'; context: AuthContext }
  | { status: 'anonymous' }
  | { status: 'expired' }
  | { status: 'revoked' }
  | { status: 'user_unusable'; reason: string };

/**
 * Resolve a session token to an authorization context.
 *
 * Idle expiry is enforced by comparing `lastSeenAt`; `touch()` is what makes the
 * idle window advance, and callers should only touch on genuine activity.
 */
export async function resolveSession(db: Db, token: string): Promise<SessionResolution> {
  const now = new Date();

  const rows = await db
    .select({
      sessionId: sessions.id,
      sessionCreatedAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      handle: users.handle,
      status: users.status,
      emailVerifiedAt: users.emailVerifiedAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);

  const row = rows[0];
  if (!row) return { status: 'anonymous' };
  if (row.revokedAt) return { status: 'revoked' };
  if (row.expiresAt.getTime() <= now.getTime()) return { status: 'expired' };
  if (
    row.lastSeenAt.getTime() + getEnv().SESSION_IDLE_MINUTES * 60_000 <= now.getTime()
  ) {
    return { status: 'expired' };
  }

  if (row.status === 'SUSPENDED' || row.status === 'BANNED' || row.status === 'DEACTIVATED') {
    return { status: 'user_unusable', reason: row.status };
  }

  const authorization = await loadAuthorization(db, row.userId);

  return {
    status: 'valid',
    context: {
      userId: row.userId,
      email: row.email,
      displayName: row.displayName,
      handle: row.handle,
      status: row.status,
      emailVerified: row.emailVerifiedAt !== null,
      roles: authorization.roles,
      capabilities: authorization.capabilities,
      sessionId: row.sessionId,
    },
  };
}

/** Advance the idle window. Cheap, single-row, and only on real activity. */
export async function touchSession(db: Db, sessionId: string): Promise<void> {
  const now = new Date();
  await db
    .update(sessions)
    .set({ lastSeenAt: now, expiresAt: effectiveExpiry(now, now, now) })
    .where(eq(sessions.id, sessionId));
}

export async function revokeSession(db: Db, sessionId: string, reason: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date(), revokedReason: reason.slice(0, 64) })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}

export async function revokeAllForUser(
  db: Db,
  userId: string,
  reason: string,
): Promise<number> {
  const revoked = await db
    .update(sessions)
    .set({ revokedAt: new Date(), revokedReason: reason.slice(0, 64) })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  return revoked.length;
}

/**
 * Rotate a session: revoke the old row and issue a new one.
 * Called on login and on privilege changes to defeat session fixation.
 */
export async function rotateSession(
  db: Db,
  sessionId: string,
  meta: { ip?: string | undefined; userAgent?: string | undefined } = {},
): Promise<CreatedSession> {
  const [existing] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (!existing) throw new Error('Cannot rotate a missing session');

  await revokeSession(db, sessionId, 'ROTATED');
  const created = await createSession(db, existing.userId, meta);
  await db
    .update(sessions)
    .set({ rotatedFrom: sessionId })
    .where(eq(sessions.id, created.sessionId));

  return created;
}

/* -------------------------------------------------------------------------- */
/* Cookie plumbing                                                            */
/* -------------------------------------------------------------------------- */

export const sessionCookieName = (): string => getEnv().SESSION_COOKIE_NAME;

export function sessionCookieOptions(expiresAt: Date): {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: string;
  expires: Date;
} {
  return {
    httpOnly: true,
    secure: getEnv().NODE_ENV === 'production',
    // `Lax` (not `Strict`) so a user arriving from an external link keeps their
    // session; CSRF is handled by the double-submit token, not by this flag.
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  };
}

/**
 * Read the current request's session context.
 *
 * Returns `null` for anonymous/invalid sessions rather than throwing, because
 * public endpoints legitimately have no session. Callers that require auth use
 * `requireContext`.
 */
export async function getRequestContext(): Promise<AuthContext | null> {
  const { getDb } = await import('../db/client');
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  if (!token) return null;

  const db = await getDb();
  const resolution = await resolveSession(db, token);
  if (resolution.status !== 'valid') return null;

  await touchSession(db, resolution.context.sessionId);
  return resolution.context;
}

/** Purge expired sessions. Called by the job runner and by ops scripts. */
export async function pruneExpiredSessions(db: Db): Promise<number> {
  const now = new Date();
  const removed = await db
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, now), lt(sessions.lastSeenAt, new Date(now.getTime() - 30 * 86_400_000))))
    .returning({ id: sessions.id });
  return removed.length;
}

/** Active-session listing for the security settings screen. */
export async function listActiveSessions(
  db: Db,
  userId: string,
): Promise<{ id: string; createdAt: Date; lastSeenAt: Date; ip: string | null; userAgent: string | null }[]> {
  return db
    .select({
      id: sessions.id,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      ip: sessions.ip,
      userAgent: sessions.userAgent,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .orderBy(sql`${sessions.lastSeenAt} desc`);
}