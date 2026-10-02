import { NextResponse } from 'next/server';
import { getEnv } from '../lib/env';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, issueCsrfToken, setCsrfCookie } from '../http/csrf';
import { sessionCookieName, sessionCookieOptions } from './session';

/**
 * Cookie helpers.
 *
 * Isolated so the exact flags on the session cookie are defined once, in one
 * auditable place, and can be asserted directly in tests. Getting `Secure`,
 * `SameSite` or `HttpOnly` subtly wrong is the class of bug that never appears in
 * manual testing and always matters in production.
 *
 * Order matters: the CSRF token is minted first so the response body and the
 * cookie carry the same value, then cookies are attached to the already-built
 * response. `NextResponse.cookies` writes real `Set-Cookie` header entries, so
 * cookies containing commas (e.g. `Expires`) stay parseable.
 */

export interface AuthCookieInput {
  /** Opaque session token (the raw value; only its hash is stored server-side). */
  token: string;
  expiresAt: Date;
  csrfToken: string;
}

export function newCsrfToken(): string {
  return issueCsrfToken();
}

export function sessionCookieNameForEnv(): string {
  return sessionCookieName();
}

/** Default session cookie name, used by the CSRF check to detect ambient authority. */
export const SESSION_COOKIE_NAME = 'investio_session';

export function csrfCookieName(): string {
  return CSRF_COOKIE_NAME;
}

export function csrfHeaderName(): string {
  return CSRF_HEADER_NAME;
}

export function attachAuthCookies(response: NextResponse, input: AuthCookieInput): void {
  const options = sessionCookieOptions(input.expiresAt);
  response.cookies.set({
    name: sessionCookieName(),
    value: input.token,
    httpOnly: options.httpOnly,
    secure: options.secure,
    sameSite: options.sameSite,
    path: options.path,
    expires: options.expires,
  });

  // Readable by our own JS on purpose: it must be echoed back in X-CSRF-Token.
  response.cookies.set(setCsrfCookie(input.csrfToken));
}

export function clearAuthCookies(response: NextResponse): void {
  response.cookies.set({
    name: sessionCookieName(),
    value: '',
    httpOnly: true,
    secure: getEnv().NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  response.cookies.set({ name: CSRF_COOKIE_NAME, value: '', path: '/', maxAge: 0 });
}

/**
 * Mint a CSRF token, put it in the body, and mirror it into the cookie.
 * Used by `/api/auth/session` so a bootstrapping client always has a valid pair.
 */
export function respondWithCsrfToken<TPayload>(
  payload: TPayload,
  status: number,
  requestId: string,
  options: { reuseExisting?: string | undefined } = {},
): NextResponse<TPayload & { csrfToken: string }> {
  const csrfToken = options.reuseExisting ?? issueCsrfToken();
  const response = NextResponse.json({ ...payload, csrfToken }, {
    status,
    headers: {
      'x-request-id': requestId,
      'cache-control': 'no-store',
    },
  }) as NextResponse<TPayload & { csrfToken: string }>;

  response.cookies.set(setCsrfCookie(csrfToken));
  return response;
}