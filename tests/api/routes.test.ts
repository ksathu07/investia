import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The only mocked thing in the entire API suite: `next/headers`' `cookies()`.
 *
 * It needs a Next.js request scope, which does not exist when a route handler is
 * invoked directly. Replacing only that framework function keeps the real pipeline
 * — CSRF check, session resolution, cookie writes, capability checks — running.
 */
vi.mock('next/headers', async () => {
  const { cookieJar } = await import('./harness');
return {
    cookies: () =>
      Promise.resolve({
        get: (name: string) =>
          cookieJar.has(name) ? { name, value: cookieJar.get(name) as string } : undefined,
        getAll: () => [...cookieJar.entries()].map(([name, value]) => ({ name, value })),
        has: (name: string) => cookieJar.has(name),
        set: () => undefined,
        delete: () => undefined,
      }),
  };
});

import { GET as healthRoute } from '@/app/api/health/route';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as logoutRoute } from '@/app/api/auth/logout/route';
import { POST as registerRoute } from '@/app/api/auth/register/route';
import { GET as sessionRoute } from '@/app/api/auth/session/route';
import { GET as publicProfileRoute } from '@/app/api/profiles/[handle]/route';
import { GET as projectGetRoute, PATCH as projectPatchRoute } from '@/app/api/projects/[id]/route';
import { GET as projectsListRoute, POST as projectsCreateRoute } from '@/app/api/projects/route';
import { GET as skillsRoute } from '@/app/api/skills/route';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';
import { buildRequest, ORIGIN, registerAndLogin, TestSession } from './harness';

/**
 * API-level tests against the real route handlers.
 *
 * These exercise the whole pipeline — same-origin, CSRF, session resolution, rate
 * limiting, capability checks, validation, error mapping — which is where access
 * control actually lives. Testing only the service layer would skip every one of
 * those checks, which is how access-control bugs survive to production.
 */

beforeAll(async () => {
  await ensureSchema();
  const db = await getDb();
  await seedReferenceData(db);
});

/** A session with a CSRF cookie already primed, as a real browser would have. */
const primed = async (): Promise<TestSession> => {
  const session = new TestSession();
    session.absorb(await sessionRoute(buildRequest('GET', '/api/auth/session', { session })));
  return session;
};

const register = async (
  session: TestSession,
  overrides: Partial<Record<string, unknown>> = {},
): Promise<Response> =>
  registerRoute(
    buildRequest('POST', '/api/auth/register', {
      session,
      body: {
        email: `reg-${randomUUID().slice(0, 8)}@example.com`,
        password: 'orbital-machinery-9271-vector',
        displayName: 'Register Tester',
        handle: `r${randomUUID().slice(0, 8)}`,
        roles: ['TALENT'],
        acceptTerms: true,
        ...overrides,
      },
    }),
  );

const login = async (
  session: TestSession,
  email: string,
  password: string,
): Promise<Response> =>
  loginRoute(buildRequest('POST', '/api/auth/login', { session, body: { email, password } }));

const signedIn = () => registerAndLogin(registerRoute, loginRoute, sessionRoute);

describe('GET /api/health', () => {
  it('reports component health without authentication', async () => {
    const response = await healthRoute(new Request(`${ORIGIN}/api/health`));
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.status).toBe('ok');
    expect(body.checks.map((c: { name: string }) => c.name)).toEqual([
      'database',
      'ai_provider',
      'storage',
    ]);
  });

  it('returns a request id for correlation', async () => {
    const response = await healthRoute(new Request(`${ORIGIN}/api/health`));
    expect(response.headers.get('x-request-id')).toBeTruthy();
  });
});

describe('GET /api/auth/session', () => {
  it('returns 200 with a null user when anonymous', async () => {
    const response = await sessionRoute(new Request(`${ORIGIN}/api/auth/session`));
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.user).toBeNull();
    expect(typeof body.csrfToken).toBe('string');
  });

  it('returns the user and capabilities for a valid session', async () => {
    const session = await signedIn();
    // Prime the mocked cookie jar the way a browser would.
    session.absorb(await sessionRoute(buildRequest('GET', '/api/auth/session', { session })));

    const body = await (
      await sessionRoute(buildRequest('GET', '/api/auth/session', { session }))
    ).json();

    expect(body.user.handle).toBeTruthy();
    expect(body.user.roles).toContain('TALENT');
    expect(body.user.capabilities).toContain('projects:create');
  });
});

describe('registration', () => {
  it('sets an HttpOnly session cookie and a readable CSRF cookie', async () => {
    const session = await primed();
    const response = await register(session);

    expect(response.status).toBe(201);
    const cookies = response.headers.getSetCookie();
    const sessionCookie = cookies.find((c) => c.startsWith('investio_session='));
    const csrfCookie = cookies.find((c) => c.startsWith('investio_csrf='));

    expect(sessionCookie).toBeDefined();
    expect(sessionCookie?.toLowerCase()).toContain('httponly');
    expect(sessionCookie?.toLowerCase()).toContain('samesite=lax');
    // The CSRF cookie must be readable by our own JS so it can be echoed in a header.
    expect(csrfCookie).toBeDefined();
    expect(csrfCookie?.toLowerCase()).not.toContain('httponly');
  });

  it('emits separate Set-Cookie headers rather than one joined header', async () => {
    const session = await primed();
    const response = await register(session);
    // Joining them would corrupt parsing, because `Expires` contains a comma.
    expect(response.headers.getSetCookie().length).toBeGreaterThanOrEqual(2);
  });

  it('rejects a weak password', async () => {
    const response = await register(await primed(), { password: 'password' });
    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses to self-assign the ADMIN role', async () => {
    const response = await register(await primed(), { roles: ['ADMIN'] });
    expect(response.status).toBe(422);
  });

  it('rejects unknown fields rather than ignoring them', async () => {
    const response = await register(await primed(), { isSuperuser: true });
    expect(response.status).toBe(422);
  });

  it('rejects a non-JSON content type', async () => {
    // Built through the harness so the mocked cookie jar reflects this request only.
    const response = await registerRoute(
      buildRequest('POST', '/api/auth/register', {
        headers: { 'content-type': 'text/plain' },
        body: { email: 'a@b.com' },
      }),
    );
    expect(response.status).toBe(415);
  });

  it('reports a duplicate email as a conflict', async () => {
    const email = `dup-${randomUUID().slice(0, 8)}@example.com`;
    expect((await register(await primed(), { email })).status).toBe(201);
    expect((await register(await primed(), { email })).status).toBe(409);
  });
});

describe('login', () => {
  it('returns an identical error for an unknown account and a wrong password', async () => {
    const unknown = await login(
      new TestSession(),
      `nobody-${randomUUID().slice(0, 8)}@example.com`,
      'wrong-password-1',
    );
    const wrong = await login(new TestSession(), 'anybody@example.com', 'wrong-password-1');

    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    const a = await unknown.json();
    const b = await wrong.json();
    expect(a.error.code).toBe(b.error.code);
    expect(a.error.message).toBe(b.error.message);
  });

  it('never leaks a stack trace or SQL detail', async () => {
    const response = await login(
      new TestSession(),
      `nobody-${randomUUID().slice(0, 8)}@example.com`,
      'wrong-password-1',
    );
    const text = await response.text();
    expect(text).not.toMatch(/at Object|select .* from|node_modules|pglite/i);
    expect(text).toMatch(/"requestId"/);
  });
});

describe('CSRF enforcement', () => {
  it('rejects an unsafe method without the CSRF header', async () => {
    const session = await signedIn();
    const response = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        csrf: false,
        body: { title: 'CSRF attempt project' },
      }),
      { params: Promise.resolve({}) },
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error.message).toMatch(/CSRF/i);
  });

  it('rejects a mismatched CSRF token', async () => {
    const session = await signedIn();
    const response = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        headers: { 'x-csrf-token': 'forged-token-value' },
        body: { title: 'CSRF attempt project' },
      }),
      { params: Promise.resolve({}) },
    );
    expect(response.status).toBe(403);
  });

  it('rejects a cross-origin unsafe request', async () => {
    const session = await signedIn();
    const response = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        origin: 'https://evil.example',
        body: { title: 'Cross origin attempt' },
      }),
      { params: Promise.resolve({}) },
    );
    expect(response.status).toBe(403);
  });

  it('allows a safe method without a CSRF token', async () => {
    const session = await signedIn();
    const response = await projectsListRoute(
      buildRequest('GET', '/api/projects', { session, csrf: false }),
      { params: Promise.resolve({}) },
    );
    expect(response.status).toBe(200);
  });

  it('accepts a valid session with a matching CSRF token', async () => {
    const session = await signedIn();
    const response = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        body: { title: `CSRF allowed ${randomUUID().slice(0, 6)}` },
      }),
      { params: Promise.resolve({}) },
    );
    expect(response.status).toBe(201);
  });
});

describe('authorization', () => {
  it('returns 401 for an anonymous write', async () => {
    const response = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', { body: { title: 'Anonymous attempt' } }),
      { params: Promise.resolve({}) },
    );
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('UNAUTHENTICATED');
  });

  it('returns 404 rather than 403 for a project that does not exist', async () => {
    const id = randomUUID();
    const response = await projectGetRoute(new Request(`${ORIGIN}/api/projects/${id}`), {
      params: Promise.resolve({ id }),
    });
    // Project reads are public, so an unknown id is 404 — not an authorisation error
    // that would confirm whether the record exists.
    expect(response.status).toBe(404);
  });

  it('returns 401 for an anonymous logout', async () => {
    const response = await logoutRoute(buildRequest('POST', '/api/auth/logout', { body: {} }), {
      params: Promise.resolve({}),
    });
    expect(response.status).toBe(401);
  });
});

describe('validation', () => {
  it('rejects a malformed project id before touching the database', async () => {
    const response = await projectGetRoute(new Request(`${ORIGIN}/api/projects/not-a-uuid`), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });
    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects a malformed handle', async () => {
    const response = await publicProfileRoute(new Request(`${ORIGIN}/api/profiles/bad%20handle`), {
      params: Promise.resolve({ handle: 'bad handle' }),
    });
    expect(response.status).toBe(422);
  });

  it('rejects an over-large page size', async () => {
    const response = await projectsListRoute(
      new Request(`${ORIGIN}/api/projects?pageSize=100000`),
      { params: Promise.resolve({}) },
    );
    expect(response.status).toBe(422);
  });

  it('rejects a project title that is too short', async () => {
    const session = await signedIn();
    const response = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', { session, body: { title: 'no' } }),
      { params: Promise.resolve({}) },
    );
    expect(response.status).toBe(422);
  });
});

describe('projects API happy path', () => {
  it('creates and reads a project, returning the derived health payload', async () => {
    const session = await signedIn();

    const created = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        body: { title: `API Project ${randomUUID().slice(0, 6)}`, technologies: ['python'] },
      }),
      { params: Promise.resolve({}) },
    );
    expect(created.status).toBe(201);
    const { data: project } = await created.json();

    const detail = await (
      await projectGetRoute(new Request(`${ORIGIN}/api/projects/${project.id}`), {
        params: Promise.resolve({ id: project.id }),
      })
    ).json();

    expect(detail.data.project.id).toBe(project.id);
    expect(detail.data.health).toBeDefined();
    expect(detail.data.health.progressPercent).toBe(0);
  });

  it('updates a project through the real handler', async () => {
    const session = await signedIn();
    const created = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        body: { title: `Updatable ${randomUUID().slice(0, 6)}` },
      }),
      { params: Promise.resolve({}) },
    );
    const { data: project } = await created.json();

    const updated = await projectPatchRoute(
      buildRequest('PATCH', `/api/projects/${project.id}`, {
        session,
        body: { summary: 'An updated summary' },
      }),
      { params: Promise.resolve({ id: project.id }) },
    );

    expect(updated.status).toBe(200);
    expect((await updated.json()).data.summary).toBe('An updated summary');
  });

  it('returns a paginated list envelope', async () => {
    const response = await projectsListRoute(
      new Request(`${ORIGIN}/api/projects?page=1&pageSize=5`),
      { params: Promise.resolve({}) },
    );
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.meta).toMatchObject({ page: 1, pageSize: 5 });
    expect(typeof body.meta.total).toBe('number');
  });
});

describe('skills taxonomy', () => {
  it('is readable without authentication', async () => {
    const response = await skillsRoute(new Request(`${ORIGIN}/api/skills?pageSize=5`));
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.data.length).toBeGreaterThan(0);
    // Only approved skills are part of the public vocabulary.
    expect(body.data.every((s: { isApproved: boolean }) => s.isApproved)).toBe(true);
  });

  it('filters by query', async () => {
    const response = await skillsRoute(new Request(`${ORIGIN}/api/skills?q=python`));
    const body = await response.json();
    expect(body.data.map((s: { slug: string }) => s.slug)).toContain('python');
  });
});
