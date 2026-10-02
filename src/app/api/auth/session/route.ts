import { eq } from 'drizzle-orm';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { getDb } from '@/server/db/client';
import { users } from '@/server/db/schema/identity';
import { csrfCookieName, respondWithCsrfToken } from '@/server/auth/cookies';
import { loadAuthorization } from '@/server/auth/policy';
import { getRequestContext } from '@/server/auth/session';
import { contextLogger } from '@/server/lib/logger';
import { resolveRequestId } from '@/server/http/request-id';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/auth/session
 *
 * Returns the current session's user, roles and capabilities plus a CSRF token.
 * Always 200 — an anonymous caller is a valid state (`user: null`), not an error —
 * so the client can bootstrap without branching on status codes.
 *
 * Hand-written rather than routed through `defineRoute`, because this endpoint
 * must never require authentication and must never 401.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const requestId = resolveRequestId(request.headers);
  const log = contextLogger({ requestId, route: '/api/auth/session' });

  const jar = await cookies();
  const existingCsrf = jar.get(csrfCookieName())?.value;

  const auth = await getRequestContext();

  if (!auth) {
    return respondWithCsrfToken({ user: null }, 200, requestId, { reuseExisting: existingCsrf });
  }

  const db = await getDb();
  const [row] = await db
    .select({ status: users.status, emailVerifiedAt: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.id, auth.userId))
    .limit(1);

  // The account may have been suspended or deleted while the session was alive.
  if (!row) {
    return respondWithCsrfToken({ user: null }, 200, requestId, { reuseExisting: existingCsrf });
  }

  const authorization = await loadAuthorization(db, auth.userId);
  log.debug({ userId: auth.userId }, 'session resolved');

  return respondWithCsrfToken(
    {
      user: {
        id: auth.userId,
        email: auth.email,
        displayName: auth.displayName,
        handle: auth.handle,
        status: row.status,
        emailVerified: row.emailVerifiedAt !== null,
        roles: authorization.roles,
        capabilities: [...authorization.capabilities],
      },
    },
    200,
    requestId,
    { reuseExisting: existingCsrf },
  );
}