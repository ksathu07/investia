/**
 * API test harness.
 *
 * `next/headers`' `cookies()` only works inside a Next.js request scope, so a route
 * handler cannot be invoked directly without replacing it. The mock itself lives in
 * the test file (Vitest requires `vi.mock` factories to be declared there), and it
 * reads the `cookieJar` exported from this module — so the real pipeline (CSRF check,
 * session resolution, cookie writes) still runs unchanged.
 */

import { randomUUID } from 'node:crypto';

/** The jar the mocked `cookies()` reads from. */
export const cookieJar = new Map<string, string>();

const ORIGIN = 'http://localhost:3000';
export { ORIGIN };

/**
 * A cookie jar that stands in for one browser.
 *
 * `set-cookie` headers are parsed one at a time rather than joined, because a single
 * header containing several cookies would be ambiguous — and because `Expires`
 * itself contains a comma.
 */
export class TestSession {
  private readonly store = new Map<string, string>();

  absorb(response: Response): void {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      if (!pair) continue;
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (value === '') this.store.delete(name);
      else this.store.set(name, value);
    }
  }

  header(): string {
    return [...this.store.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  get(name: string): string | undefined {
    return this.store.get(name);
  }
}

/**
 * Point the mocked `cookies()` at exactly the cookies this request carries.
 *
 * Without this the jar would be a global that leaks one test's session into the next,
 * which would silently turn anonymous-request assertions into authenticated ones.
 */
function primeCookieJar(cookieHeader: string | undefined): void {
  cookieJar.clear();
  if (!cookieHeader) return;
  for (const pair of cookieHeader.split(/;\s*/)) {
    const index = pair.indexOf('=');
    if (index < 0) continue;
    cookieJar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
}

/** The shape Next.js hands a route handler, loosely typed for test convenience. */
export type RouteHandler = (
  request: Request,
  context?: { params: Promise<Record<string, string>> },
) => Promise<Response>;

export interface RequestOptions {
  session?: TestSession;
  body?: unknown;
  /**
   * A body sent verbatim instead of JSON-encoded.
   *
   * Needed for `multipart/form-data`, where the bytes are the request. Passing such a body
   * as `body` would have it run through `JSON.stringify`, which turns a `Uint8Array` into
   * `{"0":37,...}` — a test that appears to upload a file and silently uploads an object.
   */
  rawBody?: BodyInit;
  /** Set false to omit the CSRF header (used by negative tests). */
  csrf?: boolean;
  origin?: string;
  headers?: Record<string, string>;
}

export function buildRequest(
  method: string,
  path: string,
  options: RequestOptions = {},
): Request {
  const headers: Record<string, string> = {
    origin: options.origin ?? ORIGIN,
    ...(options.headers ?? {}),
  };
  if (options.rawBody !== undefined && headers['content-type'] === undefined) {
    headers['content-type'] = 'application/octet-stream';
  }
  if (options.body !== undefined && headers['content-type'] === undefined) {
    headers['content-type'] = 'application/json';
  }
  if (options.session) headers.cookie = options.session.header();

  // An explicitly supplied header always wins, so a test can forge one.
  if (
    options.csrf !== false &&
    options.session &&
    headers['x-csrf-token'] === undefined
  ) {
    const token = options.session.get('investio_csrf');
    if (token) headers['x-csrf-token'] = token;
  }

  primeCookieJar(headers.cookie);

  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
}

/**
 * Register a fresh talent user and return its session.
 *
 * The CSRF cookie is primed first, exactly as a browser would: `/api/auth/session`
 * issues one, and registration/login reject a cookie-authenticated unsafe request
 * without a matching header. Skipping this step would mean testing a flow the real
 * client cannot perform.
 */
export async function registerAndLogin(
  registerRoute: RouteHandler,
  loginRoute: RouteHandler,
  sessionRoute: RouteHandler,
  options: { roles?: string[] } = {},
): Promise<TestSession> {
  const session = new TestSession();

  // Prime the CSRF cookie, exactly as a browser would before submitting a form.
  session.absorb(await sessionRoute(buildRequest('GET', '/api/auth/session', { session })));

  const credentials = {
    email: `api-${randomUUID().slice(0, 8)}@example.com`,
    password: 'orbital-machinery-9271-vector',
    displayName: 'API Tester',
    handle: `t${randomUUID().slice(0, 8)}`,
    roles: options.roles ?? ['TALENT'],
    acceptTerms: true,
  };

  const registered = await registerRoute(
    buildRequest('POST', '/api/auth/register', { session, body: credentials }),
  );
  if (registered.status !== 201) {
    const detail = await registered.text();
    throw new Error(`registration failed: ${registered.status} ${detail}`);
  }
  session.absorb(registered);

  const loggedIn = await loginRoute(
    buildRequest('POST', '/api/auth/login', {
      session,
      body: { email: credentials.email, password: credentials.password },
    }),
  );
  if (loggedIn.status !== 200) {
    const detail = await loggedIn.text();
    throw new Error(`login failed: ${loggedIn.status} ${detail}`);
  }
  session.absorb(loggedIn);

  return session;
}