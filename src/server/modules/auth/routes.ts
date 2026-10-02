import type { NextResponse } from 'next/server';
import { attachAuthCookies, clearAuthCookies, newCsrfToken } from '../../auth/cookies';
import { dataResponse } from '../../http/respond';
import { auditMetaFrom } from '../audit/service';
import type { Db } from '../../db/client';
import type { AuthResponse } from './schemas';
import { login, logout, register } from './service';

/**
 * HTTP adapters for authentication.
 *
 * Each handler is exactly: parse → call service → map to a response. No business
 * rule lives in this file — those belong in `service.ts`, where they can be tested
 * without HTTP.
 */

interface RequestMeta {
  requestId: string;
  ip?: string | undefined;
  userAgent?: string | undefined;
}

function metaFrom(request: Request, requestId: string): RequestMeta {
  return { requestId, ...auditMetaFrom(request) };
}

export interface RegisterResponse {
  userId: string;
  emailVerified: boolean;
  roles: string[];
  csrfToken: string;
}

export async function handleRegister(
  db: Db,
  request: Request,
  body: unknown,
  requestId: string,
): Promise<NextResponse> {
  const input = body as Parameters<typeof register>[1];
  const result = await register(db, input, metaFrom(request, requestId));

  const csrfToken = newCsrfToken();
  const response = dataResponse<RegisterResponse>(
    { userId: result.userId, emailVerified: false, roles: input.roles, csrfToken },
    201,
    requestId,
  );
  attachAuthCookies(response, { token: result.token, expiresAt: result.expiresAt, csrfToken });
  return response;
}

export async function handleLogin(
  db: Db,
  request: Request,
  body: unknown,
  requestId: string,
): Promise<NextResponse> {
  const outcome = await login(db, body as Parameters<typeof login>[1], metaFrom(request, requestId));

  const user: AuthResponse['user'] = {
    id: outcome.user.id,
    email: outcome.user.email,
    displayName: outcome.user.displayName,
    handle: outcome.user.handle,
    status: outcome.user.status,
    emailVerified: outcome.user.emailVerified,
    roles: outcome.user.roles,
    capabilities: outcome.user.capabilities,
  };

  const csrfToken = newCsrfToken();
  const response = dataResponse<AuthResponse>({ user, csrfToken }, 200, requestId);
  attachAuthCookies(response, {
    token: outcome.result.token,
    expiresAt: outcome.result.expiresAt,
    csrfToken,
  });
  return response;
}

export async function handleLogout(
  db: Db,
  request: Request,
  auth: { sessionId: string; userId: string },
  requestId: string,
): Promise<NextResponse> {
  await logout(db, auth.sessionId, auth.userId, metaFrom(request, requestId));
  const response = dataResponse({ ok: true }, 200, requestId);
  clearAuthCookies(response);
  return response;
}