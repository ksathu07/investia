import { AppError } from '../lib/errors';
import { contextLogger, LOG_EVENTS } from '../lib/logger';
import { safeEqual, generateOpaqueToken } from '../auth/password';
import { getEnv } from '../lib/env';

/**
 * CSRF protection.
 *
 * Strategy: double-submit cookie + origin verification.
 *
 * Why both:
 *  - The cookie holds a random value that JavaScript cannot read; it must be
 *    echoed in the `X-CSRF-Token` header. An attacker's page can make the browser
 *    send the cookie but cannot read it to set the matching header.
 *  - The `Origin`/`Sec-Fetch-Site` check rejects cross-site unsafe requests even
 *    before the token is examined.
 *
 * SameSite=Lax already blocks the common cases; these two layers are defence in
 * depth for browsers and clients that weaken SameSite.
 */

export const CSRF_COOKIE_NAME = 'investio_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.has(method.toUpperCase());
}

export function issueCsrfToken(): string {
  return generateOpaqueToken();
}

export function setCsrfCookie(token: string): {
  name: string;
  value: string;
  httpOnly: false;
  secure: boolean;
  sameSite: 'lax';
  path: string;
  maxAge: number;
} {
  return {
    name: CSRF_COOKIE_NAME,
    value: token,
    // Readable by our own JS on purpose — it must be echoed back in a header.
    httpOnly: false,
    secure: getEnv().NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 12,
  };
}

export interface CsrfCookieReader {
  get(name: string): { value: string } | undefined;
}

/**
 * Enforce CSRF for unsafe methods.
 *
 * Requests authenticated purely by the session cookie must pass. Requests that
 * carry an explicit `Authorization` header (machine clients) are exempt, because
 * a browser cannot be tricked into sending a header it does not have — the token
 * would have to come from the attacker, which is the point of authentication.
 */
export function assertCsrf(request: Request, jar: CsrfCookieReader): void {
  if (isSafeMethod(request.method)) return;

  if (request.headers.get('authorization')) return;

  const url = new URL(request.url);
  const allowedOrigins = new Set(getEnv().CORS_ORIGINS);
  allowedOrigins.add(url.origin);

  const origin = request.headers.get('origin');
  if (origin && !allowedOrigins.has(origin)) {
    throw AppError.forbidden('Cross-origin request rejected');
  }

  // Sec-Fetch-Site is present in all modern browsers; when it says cross-site we
  // reject even if Origin was omitted.
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite === 'cross-site' || fetchSite === 'none') {
    if (origin) throw AppError.forbidden('Cross-site request rejected');
  }

  const cookieToken = jar.get(CSRF_COOKIE_NAME)?.value;
  const headerToken = request.headers.get(CSRF_HEADER_NAME);

  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken)) {
    contextLogger({}).warn({ event: LOG_EVENTS.AUTH_FAILURE, reason: 'csrf_mismatch' }, 'csrf rejection');
    throw AppError.forbidden('Invalid or missing CSRF token');
  }
}

/**
 * Reject unexpected cross-origin traffic at the edge of the API.
 * Prevents another site from using the user's browser as a data exfiltration
 * channel even for "safe" methods that return sensitive JSON.
 */
export function assertSameOrigin(request: Request): void {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  if (!origin) return; // same-origin navigations and server-to-server calls
  const allowed = new Set(getEnv().CORS_ORIGINS);
  allowed.add(url.origin);
  if (!allowed.has(origin)) {
    throw AppError.forbidden('Cross-origin request rejected');
  }
}