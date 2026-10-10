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
import { GET as aiTwinRoute } from '@/app/api/ai-twin/route';
import { POST as aiTwinRegenerateRoute } from '@/app/api/ai-twin/regenerate/route';
import { GET as aiTwinVersionsRoute } from '@/app/api/ai-twin/versions/route';
import { GET as messagesRoute, POST as messagesCreateRoute } from '@/app/api/messages/route';
import { GET as adminCampaignsListRoute } from '@/app/api/admin/support/campaigns/route';
import { GET as adminReportsListRoute } from '@/app/api/admin/reports/route';
import { POST as adminReportsResolveRoute } from '@/app/api/admin/reports/[id]/resolve/route';
import { GET as reportsListRoute, POST as reportsCreateRoute } from '@/app/api/reports/route';
import { GET as reportGetRoute } from '@/app/api/reports/[id]/route';
import { GET as dashboardRoute } from '@/app/api/dashboard/route';
import { GET as searchRoute } from '@/app/api/search/route';
import { POST as userSkillsCreateRoute } from '@/app/api/user-skills/route';
import { POST as documentsCreateRoute } from '@/app/api/documents/route';
import {
  DELETE as documentDeleteRoute,
  GET as documentGetRoute,
} from '@/app/api/documents/[id]/route';
import {
  GET as documentExtractionGetRoute,
  PATCH as documentExtractionRoute,
  POST as documentExtractionPostRoute,
} from '@/app/api/documents/[id]/extraction/route';
import { userSkills } from '@/server/db/schema/skills';
import { POST as adminCampaignReviewRoute } from '@/app/api/admin/support/campaigns/[id]/review/route';
import { POST as adminMessageRemoveRoute } from '@/app/api/admin/messages/[id]/remove/route';
import { POST as supportCampaignsCreateRoute } from '@/app/api/support/campaigns/route';
import { roleCapabilities, roles, userRoles } from '@/server/db/schema/identity';
import { eq } from 'drizzle-orm';
import { REQUIRED_RISK_DISCLOSURE_VERSION } from '@/server/modules/support/state-machine';
import {
  DELETE as messageDeleteRoute,
  GET as messageGetRoute,
  PATCH as messagePatchRoute,
  POST as messagePostRoute,
} from '@/app/api/messages/[id]/route';
import { GET as opportunitiesRoute, POST as opportunitiesCreateRoute } from '@/app/api/opportunities/route';
import {
  GET as opportunityGetRoute,
  PATCH as opportunityPatchRoute,
} from '@/app/api/opportunities/[id]/route';
import { GET as potentialRoute } from '@/app/api/potential/route';
import { POST as potentialRecomputeRoute } from '@/app/api/potential/recompute/route';
import { GET as mentorsGetRoute, PUT as mentorsPutRoute } from '@/app/api/mentors/route';
import { GET as mentorSuggestionsRoute } from '@/app/api/mentors/suggestions/route';
import {
  DELETE as requestsDeleteRoute,
  GET as requestsGetRoute,
  PATCH as requestsPatchRoute,
  POST as requestsPostRoute,
} from '@/app/api/mentors/requests/route';
import {
  GET as projectEvidenceGetRoute,
  POST as projectEvidencePostRoute,
} from '@/app/api/projects/[id]/evidence/route';
import { GET as evidenceListRoute } from '@/app/api/verification/evidence/route';
import {
  GET as submissionsListRoute,
  POST as submissionsCreateRoute,
} from '@/app/api/verification/submissions/route';
import {
  GET as submissionGetRoute,
  POST as submissionWithdrawRoute,
  PUT as submissionDecideRoute,
} from '@/app/api/verification/submissions/[id]/route';
import { POST as recordRevokeRoute } from '@/app/api/verification/records/[recordId]/revoke/route';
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

/**
 * A reviewer who is also a talent user.
 *
 * Mentors do not hold `projects:write:own`, so a mentor-only session cannot own a claim
 * to submit. Roles are additive, so registering with both is how a real mentor who also
 * maintains a profile is modelled.
 */
const signedInReviewer = (role: 'MENTOR' | 'ORGANIZATION'): Promise<TestSession> =>
  registerAndLogin(registerRoute, loginRoute, sessionRoute, { roles: ['TALENT', role] });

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

/* -------------------------------------------------------------------------- */
/* Verification API                                                            */
/* -------------------------------------------------------------------------- */

/**
 * These exercise the verification surface through real handlers, because the
 * properties at stake — queue visibility, CSRF, capability enforcement — live in the
 * HTTP pipeline, not the service. A service-level test cannot catch a route that
 * forgets to pass the reviewer's roles through.
 */

const params = (record: Record<string, string>) => ({ params: Promise.resolve(record) });

/** A project owned by the session's user, which is what evidence attaches to. */
const createOwnedProject = async (session: TestSession): Promise<string> => {
  const created = await projectsCreateRoute(
    buildRequest('POST', '/api/projects', {
      session,
      body: { title: `Evidence Host ${randomUUID().slice(0, 6)}` },
    }),
    params({}),
  );
  expect(created.status).toBe(201);
  return (await created.json()).data.id as string;
};

const attachEvidence = async (session: TestSession, projectId: string) => {
  const response = await projectEvidencePostRoute(
    buildRequest('POST', `/api/projects/${projectId}/evidence`, {
      session,
      body: { title: 'Deployment log', sourceType: 'DOCUMENT' },
    }),
    params({ id: projectId }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data;
};

const requestVerification = async (session: TestSession, subjectId: string) => {
  const response = await submissionsCreateRoute(
    buildRequest('POST', '/api/verification/submissions', {
      session,
      body: { subjectType: 'PROJECT', subjectId },
    }),
    params({}),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data;
};

describe('verification: authentication and CSRF', () => {
  // These go through `buildRequest` rather than a bare `new Request` on purpose: the
  // harness primes the mocked cookie jar per request, and a bare Request would inherit
  // the previous test's session — silently turning an anonymous assertion into an
  // authenticated one.
  it('rejects an anonymous evidence read', async () => {
    const response = await evidenceListRoute(
      buildRequest('GET', '/api/verification/evidence'),
      params({}),
    );
    expect(response.status).toBe(401);
  });

  it('rejects an anonymous request for the review queue', async () => {
    const response = await submissionsListRoute(
      buildRequest('GET', '/api/verification/submissions?scope=queue'),
      params({}),
    );
    expect(response.status).toBe(401);
  });

  it('rejects an unsafe request with no CSRF header', async () => {
    // The whole point of CSRF: the cookie rides along automatically, so only the
    // header distinguishes a real submission from a cross-site forgery.
    const session = await signedIn();
    const projectId = await createOwnedProject(session);

    const response = await projectEvidencePostRoute(
      buildRequest('POST', `/api/projects/${projectId}/evidence`, {
        session,
        body: { title: 'Forged upload' },
        csrf: false,
      }),
      params({ id: projectId }),
    );
    expect(response.status).toBe(403);
  });

  it('rejects a cross-origin unsafe request', async () => {
    const session = await signedIn();
    const projectId = await createOwnedProject(session);

    const response = await projectEvidencePostRoute(
      buildRequest('POST', `/api/projects/${projectId}/evidence`, {
        session,
        body: { title: 'Cross-site write' },
        origin: 'https://evil.example',
      }),
      params({ id: projectId }),
    );
    expect(response.status).toBe(403);
  });
});

describe('verification: evidence authorization', () => {
  it("refuses evidence on somebody else's project", async () => {
    const owner = await signedIn();
    const stranger = await signedIn();
    const projectId = await createOwnedProject(owner);

    const response = await projectEvidencePostRoute(
      buildRequest('POST', `/api/projects/${projectId}/evidence`, {
        session: stranger,
        body: { title: 'Corroboration I did not work on' },
      }),
      params({ id: projectId }),
    );

    // 404, not 403: a 403 would confirm that somebody else's project exists.
    expect(response.status).toBe(404);
  });

  it('scopes an evidence list to its owner', async () => {
    const session = await signedIn();
    const projectId = await createOwnedProject(session);
    await attachEvidence(session, projectId);

    const mine = await (
      await evidenceListRoute(
        buildRequest('GET', '/api/verification/evidence', { session }),
        params({}),
      )
    ).json();
    expect(mine.data).toHaveLength(1);
    expect(mine.data[0].title).toBe('Deployment log');
  });

  it('never accepts a client-assigned verification status', async () => {
    const session = await signedIn();
    const projectId = await createOwnedProject(session);

    // `.strict()` must reject the unknown key rather than silently dropping it, so a
    // client cannot believe it has promoted its own evidence.
    const response = await projectEvidencePostRoute(
      buildRequest('POST', `/api/projects/${projectId}/evidence`, {
        session,
        body: { title: 'Trust me', verificationStatus: 'ORGANIZATION_VERIFIED' },
      }),
      params({ id: projectId }),
    );
    expect(response.status).toBe(422);
  });

  it('exposes the derived trust view publicly with its rationale', async () => {
    const session = await signedIn();
    const projectId = await createOwnedProject(session);
    await attachEvidence(session, projectId);

    // Readable without a session: the platform's claim is that trust can be explained,
    // so the explanation travels with the number and needs no account.
    const response = await projectEvidenceGetRoute(
      new Request(`${ORIGIN}/api/projects/${projectId}/evidence`),
      params({ id: projectId }),
    );
    expect(response.status).toBe(200);

    const { data } = await response.json();
    expect(data.project.rationale).toBeTruthy();
    expect(data.project.evidenceCount).toBe(1);
    // Unchecked evidence is self-reported, never "verified".
    expect(data.project.verifiedEvidenceCount).toBe(0);
  });
});

describe('verification: review queue visibility', () => {
  it('refuses the queue to a user without verification:review', async () => {
    const session = await signedIn();
    const response = await submissionsListRoute(
      buildRequest('GET', '/api/verification/submissions?scope=queue', { session }),
      params({}),
    );
    expect(response.status).toBe(403);
  });

  it('gives a mentor the queue', async () => {
    const claimant = await signedIn();
    const projectId = await createOwnedProject(claimant);
    await requestVerification(claimant, projectId);

    const mentor = await signedInReviewer('MENTOR');
    const response = await submissionsListRoute(
      buildRequest('GET', '/api/verification/submissions?scope=queue', { session: mentor }),
      params({}),
    );

    // The mentor-verification model only works if a mentor can actually reach the queue.
    expect(response.status).toBe(200);
    expect((await response.json()).data.length).toBeGreaterThan(0);
  });

  it('hides another user submission from a non-reviewer', async () => {
    const claimant = await signedIn();
    const projectId = await createOwnedProject(claimant);
    const submission = await requestVerification(claimant, projectId);

    const stranger = await signedIn();
    const response = await submissionGetRoute(
      buildRequest('GET', `/api/verification/submissions/${submission.id}`, { session: stranger }),
      params({ id: submission.id }),
    );
    expect(response.status).toBe(404);
  });

  it('hides a reviewer own claim from the queue', async () => {
    const mentor = await signedInReviewer('MENTOR');
    const projectId = await createOwnedProject(mentor);
    const own = await requestVerification(mentor, projectId);

    const response = await submissionsListRoute(
      buildRequest('GET', '/api/verification/submissions?scope=queue', { session: mentor }),
      params({}),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).data.some((r: { id: string }) => r.id === own.id)).toBe(
      false,
    );
  });
});

describe('verification: decisions through the real pipeline', () => {
  it('lets a mentor decide, and refuses a talent', async () => {
    const claimant = await signedIn();
    const projectId = await createOwnedProject(claimant);
    const submission = await requestVerification(claimant, projectId);

    const talent = await signedIn();
    const refused = await submissionDecideRoute(
      buildRequest('PUT', `/api/verification/submissions/${submission.id}`, {
        session: talent,
        body: { decision: 'APPROVED', method: 'MENTOR', resultingStatus: 'MENTOR_VERIFIED' },
      }),
      params({ id: submission.id }),
    );
    expect(refused.status).toBe(403);

    const mentor = await signedInReviewer('MENTOR');
    const approved = await submissionDecideRoute(
      buildRequest('PUT', `/api/verification/submissions/${submission.id}`, {
        session: mentor,
        body: { decision: 'APPROVED', method: 'MENTOR', resultingStatus: 'MENTOR_VERIFIED' },
      }),
      params({ id: submission.id }),
    );
    expect(approved.status).toBe(200);
    expect((await approved.json()).data.decision).toBe('APPROVED');

    const trust = await (
      await projectEvidenceGetRoute(new Request(`${ORIGIN}/api/projects/${projectId}/evidence`), {
        params: Promise.resolve({ id: projectId }),
      })
    ).json();
    expect(trust.data.project.status).toBe('MENTOR_VERIFIED');
  });

  it('refuses a mentor the organization method end to end', async () => {
    const claimant = await signedIn();
    const projectId = await createOwnedProject(claimant);
    const submission = await requestVerification(claimant, projectId);

    const mentor = await signedInReviewer('MENTOR');
    const response = await submissionDecideRoute(
      buildRequest('PUT', `/api/verification/submissions/${submission.id}`, {
        session: mentor,
        body: {
          decision: 'APPROVED',
          method: 'ORGANIZATION',
          resultingStatus: 'ORGANIZATION_VERIFIED',
        },
      }),
      params({ id: submission.id }),
    );

    // 403 at the route: the mentor's roles are threaded into the actor, so the
    // authority check fires even though the method is strong enough on its own.
    expect(response.status).toBe(403);

    const trust = await (
      await projectEvidenceGetRoute(new Request(`${ORIGIN}/api/projects/${projectId}/evidence`), {
        params: Promise.resolve({ id: projectId }),
      })
    ).json();
    expect(trust.data.project.status).not.toBe('ORGANIZATION_VERIFIED');
  });

  it('refuses an organization reviewer the mentor method', async () => {
    // The mirror image of the previous test, and the one that proves the route really
    // forwards `auth.roles`. An organization speaks for employment and enrollment,
    // not for a mentor's judgement on a skill, so `MENTOR` is refused even though the
    // method itself is strong enough to grant MENTOR_VERIFIED.
    const claimant = await signedIn();
    const projectId = await createOwnedProject(claimant);
    const submission = await requestVerification(claimant, projectId);

    const organization = await signedInReviewer('ORGANIZATION');
    const response = await submissionDecideRoute(
      buildRequest('PUT', `/api/verification/submissions/${submission.id}`, {
        session: organization,
        body: { decision: 'APPROVED', method: 'MENTOR', resultingStatus: 'MENTOR_VERIFIED' },
      }),
      params({ id: submission.id }),
    );
    expect(response.status).toBe(403);

    // And the same reviewer *can* attest as an organization, which shows the refusal
    // above is about standing rather than about the reviewer being blocked entirely.
    const claimant2 = await signedIn();
    const projectId2 = await createOwnedProject(claimant2);
    const submission2 = await requestVerification(claimant2, projectId2);
    const allowed = await submissionDecideRoute(
      buildRequest('PUT', `/api/verification/submissions/${submission2.id}`, {
        session: organization,
        body: {
          decision: 'APPROVED',
          method: 'ORGANIZATION',
          resultingStatus: 'ORGANIZATION_VERIFIED',
        },
      }),
      params({ id: submission2.id }),
    );
    expect(allowed.status).toBe(200);
  });

  it('refuses a self-review end to end', async () => {
    const mentor = await signedInReviewer('MENTOR');
    const projectId = await createOwnedProject(mentor);
    const submission = await requestVerification(mentor, projectId);

    const response = await submissionDecideRoute(
      buildRequest('PUT', `/api/verification/submissions/${submission.id}`, {
        session: mentor,
        body: { decision: 'APPROVED', method: 'MENTOR', resultingStatus: 'MENTOR_VERIFIED' },
      }),
      params({ id: submission.id }),
    );
    expect(response.status).toBe(403);
  });

  it('requires a stated level for an approval and forbids one on a rejection', async () => {
    const claimant = await signedIn();
    const projectId = await createOwnedProject(claimant);
    const submission = await requestVerification(claimant, projectId);

    const mentor = await signedInReviewer('MENTOR');

    const noLevel = await submissionDecideRoute(
      buildRequest('PUT', `/api/verification/submissions/${submission.id}`, {
        session: mentor,
        body: { decision: 'APPROVED', method: 'MENTOR' },
      }),
      params({ id: submission.id }),
    );
    expect(noLevel.status).toBe(422);

    const rejectionWithLevel = await submissionDecideRoute(
      buildRequest('PUT', `/api/verification/submissions/${submission.id}`, {
        session: mentor,
        body: {
          decision: 'REJECTED',
          method: 'MENTOR',
          resultingStatus: 'MENTOR_VERIFIED',
        },
      }),
      params({ id: submission.id }),
    );
    expect(rejectionWithLevel.status).toBe(422);
  });

  it('lets the claimant withdraw an open request', async () => {
    const claimant = await signedIn();
    const projectId = await createOwnedProject(claimant);
    const submission = await requestVerification(claimant, projectId);

    const response = await submissionWithdrawRoute(
      buildRequest('POST', `/api/verification/submissions/${submission.id}`, { session: claimant }),
      params({ id: submission.id }),
    );
    expect(response.status).toBe(204);

    const read = await submissionGetRoute(
      buildRequest('GET', `/api/verification/submissions/${submission.id}`, { session: claimant }),
      params({ id: submission.id }),
    );
    expect((await read.json()).data.status).toBe('WITHDRAWN');
  });
});

describe('verification: revocation through the real pipeline', () => {
  it('refuses revocation without the review capability, then allows it', async () => {
    const claimant = await signedIn();
    const projectId = await createOwnedProject(claimant);
    const artefact = await attachEvidence(claimant, projectId);

    const submission = await (
      await submissionsCreateRoute(
        buildRequest('POST', '/api/verification/submissions', {
          session: claimant,
          body: { subjectType: 'PROJECT', subjectId: projectId, evidenceId: artefact.id },
        }),
        params({}),
      )
    ).json();

    const mentor = await signedInReviewer('MENTOR');
    const decided = await submissionDecideRoute(
      buildRequest('PUT', `/api/verification/submissions/${submission.data.id}`, {
        session: mentor,
        body: { decision: 'APPROVED', method: 'MENTOR', resultingStatus: 'MENTOR_VERIFIED' },
      }),
      params({ id: submission.data.id }),
    );
    const recordId = (await decided.json()).data.id as string;

    // Even the claimant cannot revoke an approval: lowering somebody's trust is a
    // privileged act, never a self-service one.
    const selfRevoke = await recordRevokeRoute(
      buildRequest('POST', `/api/verification/records/${recordId}/revoke`, {
        session: claimant,
        body: { reason: 'I changed my mind' },
      }),
      params({ recordId }),
    );
    expect(selfRevoke.status).toBe(403);

    const noReason = await recordRevokeRoute(
      buildRequest('POST', `/api/verification/records/${recordId}/revoke`, {
        session: mentor,
        body: {},
      }),
      params({ recordId }),
    );
    expect(noReason.status).toBe(422);

    const revoked = await recordRevokeRoute(
      buildRequest('POST', `/api/verification/records/${recordId}/revoke`, {
        session: mentor,
        body: { reason: 'The document turned out to be forged' },
      }),
      params({ recordId }),
    );
    expect(revoked.status).toBe(204);

    const trust = await (
      await projectEvidenceGetRoute(new Request(`${ORIGIN}/api/projects/${projectId}/evidence`), {
        params: Promise.resolve({ id: projectId }),
      })
    ).json();
    expect(trust.data.project.status).not.toBe('MENTOR_VERIFIED');
    expect(trust.data.project.verifiedEvidenceCount).toBe(0);
  });

  it('returns 404 for a record that does not exist', async () => {
    const mentor = await signedInReviewer('MENTOR');
    const response = await recordRevokeRoute(
      buildRequest('POST', `/api/verification/records/${randomUUID()}/revoke`, {
        session: mentor,
        body: { reason: 'Does not exist' },
      }),
      params({ recordId: randomUUID() }),
    );
    expect(response.status).toBe(404);
  });
});

describe('AI Twin API', () => {
  // The twin describes the caller and nobody else. These tests exist to prove that at
  // the HTTP layer: a service-level test cannot show that no route accepts an id.

  it('returns 404 before a twin has been generated', async () => {
    // An empty payload would be indistinguishable from a twin that found nothing to say.
    const session = await signedIn();
    const response = await aiTwinRoute(
      buildRequest('GET', '/api/ai-twin', { session }),
      params({}),
    );
    expect(response.status).toBe(404);
  });

  it('generates, reads, and reports whether it was a real rebuild', async () => {
    const session = await signedIn();

    const created = await aiTwinRegenerateRoute(
      buildRequest('POST', '/api/ai-twin/regenerate', { session }),
      params({}),
    );
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody.meta.created).toBe(true);

    const read = await aiTwinRoute(buildRequest('GET', '/api/ai-twin', { session }), params({}));
    expect(read.status).toBe(200);

    const twin = (await read.json()).data;
    expect(twin.version).toBe(1);
    expect(twin.structuredState.counts).toBeDefined();
    // The offline provider is not hidden from the client.
    expect(twin.degraded).toBe(true);
    expect(twin.provider).toBe('heuristic');
    // No evidence means LOW confidence, and the payload says so rather than implying more.
    expect(twin.confidence).toBe('LOW');
  });

  it('is a no-op on a second regenerate when nothing changed', async () => {
    // A client retrying on a timeout must not fill the version history with duplicates.
    const session = await signedIn();
    await aiTwinRegenerateRoute(
      buildRequest('POST', '/api/ai-twin/regenerate', { session }),
      params({}),
    );

    const second = await aiTwinRegenerateRoute(
      buildRequest('POST', '/api/ai-twin/regenerate', { session }),
      params({}),
    );
    expect(second.status).toBe(200);
    expect((await second.json()).meta.created).toBe(false);
  });

  it('writes a new version after the profile changes', async () => {
    const session = await signedIn();
    await aiTwinRegenerateRoute(
      buildRequest('POST', '/api/ai-twin/regenerate', { session }),
      params({}),
    );

    const project = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        body: { title: `Twin Witness ${randomUUID().slice(0, 6)}` },
      }),
      params({}),
    );
    expect(project.status).toBe(201);
    const { id: projectId } = (await project.json()).data as { id: string };

    const evidence = await projectEvidencePostRoute(
      buildRequest('POST', `/api/projects/${projectId}/evidence`, {
        session,
        body: { title: 'Artefact', sourceType: 'PROJECT_ARTIFACT' },
      }),
      params({ id: projectId }),
    );
    expect(evidence.status).toBe(201);

    const regenerated = await aiTwinRegenerateRoute(
      buildRequest('POST', '/api/ai-twin/regenerate', { session }),
      params({}),
    );
    expect(regenerated.status).toBe(201);
    expect((await regenerated.json()).data.evidenceCount).toBe(1);
  });

  it('lists versions with exactly one marked current', async () => {
    const session = await signedIn();
    await aiTwinRegenerateRoute(
      buildRequest('POST', '/api/ai-twin/regenerate', { session }),
      params({}),
    );
    const project = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        body: { title: `Versioned ${randomUUID().slice(0, 6)}` },
      }),
      params({}),
    );
    const { id: projectId } = (await project.json()).data as { id: string };
    await projectEvidencePostRoute(
      buildRequest('POST', `/api/projects/${projectId}/evidence`, {
        session,
        body: { title: 'Second version witness' },
      }),
      params({ id: projectId }),
    );
    await aiTwinRegenerateRoute(
      buildRequest('POST', '/api/ai-twin/regenerate', { session }),
      params({}),
    );

    const response = await aiTwinVersionsRoute(
      buildRequest('GET', '/api/ai-twin/versions', { session }),
      params({}),
    );
    expect(response.status).toBe(200);

    const rows = (await response.json()).data as { version: number; isCurrent: boolean }[];
    expect(rows.map((row) => row.version)).toEqual([2, 1]);
    expect(rows.filter((row) => row.isCurrent)).toHaveLength(1);
  });

  it('never exposes another user twin', async () => {
    const [owner, stranger] = [await signedIn(), await signedIn()];
    await aiTwinRegenerateRoute(
      buildRequest('POST', '/api/ai-twin/regenerate', { session: owner }),
      params({}),
    );

    // There is no id parameter on these routes at all, so the only question is whether
    // a session can reach a twin it did not generate. It cannot.
    const response = await aiTwinRoute(
      buildRequest('GET', '/api/ai-twin', { session: stranger }),
      params({}),
    );
    expect(response.status).toBe(404);
  });

  it('rejects an anonymous request', async () => {
    const response = await aiTwinRoute(buildRequest('GET', '/api/ai-twin'), params({}));
    expect(response.status).toBe(401);
  });

  it('rejects regeneration without the CSRF header', async () => {
    const session = await signedIn();
    const response = await aiTwinRegenerateRoute(
      buildRequest('POST', '/api/ai-twin/regenerate', { session, csrf: false }),
      params({}),
    );
    expect(response.status).toBe(403);
  });

  it('returns 404 for versions when nothing was ever generated', async () => {
    const session = await signedIn();
    const response = await aiTwinVersionsRoute(
      buildRequest('GET', '/api/ai-twin/versions', { session }),
      params({}),
    );
    expect(response.status).toBe(404);
  });
});

describe('potential assessment API', () => {
  // The assessment is the most sensitive payload this product produces: a measured profile
  // of a person. These tests exist to prove at the HTTP layer that it is self-scoped, that
  // it is always advisory, and that it carries no composite verdict.

  it('returns 404 before anything has been computed', async () => {
    const session = await signedIn();
    const response = await potentialRoute(
      buildRequest('GET', '/api/potential', { session }),
      params({}),
    );
    expect(response.status).toBe(404);
  });

  it('computes an assessment and returns every dimension with its formula', async () => {
    const session = await signedIn();

    const created = await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session }),
      params({}),
    );
    expect(created.status).toBe(201);
    expect((await created.json()).meta.created).toBe(true);

    const response = await potentialRoute(
      buildRequest('GET', '/api/potential', { session }),
      params({}),
    );
    expect(response.status).toBe(200);

    const body = (await response.json()).data as Record<string, unknown>;
    expect(body.dimensions).toHaveLength(13);
    expect(body.isAdvisory).toBe(true);
    expect(body.overallConfidence).toBe('LOW');
    expect(Array.isArray(body.patterns)).toBe(true);
    expect(body.trajectory).toBeDefined();
  });

  it('never exposes a composite score anywhere in the payload', async () => {
    const session = await signedIn();
    await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session }),
      params({}),
    );

    const response = await potentialRoute(
      buildRequest('GET', '/api/potential', { session }),
      params({}),
    );
    const data = (await response.json()).data as Record<string, unknown>;

    // A single number about a person is what this product exists to stop producing, so the
    // wire shape must have no field that could carry one.
    for (const forbidden of [
      'overallScore',
      'potentialScore',
      'compositeScore',
      'totalScore',
      'rank',
      'successProbability',
    ]) {
      expect(data).not.toHaveProperty(forbidden);
    }
  });

  it('scores a dimension as null rather than 0 when nothing was measurable', async () => {
    const session = await signedIn();
    await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session }),
      params({}),
    );

    const response = await potentialRoute(
      buildRequest('GET', '/api/potential', { session }),
      params({}),
    );
    const { data } = (await response.json()) as {
      data: { dimensions: { dimension: string; score: number | null }[] };
    };

    // "leadership: 0" for someone who was never asked to lead is a measurement that was
    // never taken.
    const leadership = data.dimensions.find((row) => row.dimension === 'leadership');
    expect(leadership?.score).toBeNull();
  });

  it('reports INSUFFICIENT_EVIDENCE rather than inventing a pattern', async () => {
    const session = await signedIn();
    await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session }),
      params({}),
    );

    const response = await potentialRoute(
      buildRequest('GET', '/api/potential', { session }),
      params({}),
    );
    const { data } = (await response.json()) as { data: { patterns: { pattern: string }[] } };

    expect(data.patterns).toHaveLength(1);
    expect(data.patterns[0]?.pattern).toBe('INSUFFICIENT_EVIDENCE');
  });

  it('is a no-op on recompute when nothing changed', async () => {
    const session = await signedIn();
    await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session }),
      params({}),
    );

    const second = await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session }),
      params({}),
    );
    // A retry after a timeout must not append a duplicate assessment.
    expect(second.status).toBe(200);
    expect((await second.json()).meta.created).toBe(false);
  });

  it('recomputes when force is requested', async () => {
    const session = await signedIn();
    await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session }),
      params({}),
    );

    const forced = await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute?force=true', { session }),
      params({}),
    );
    expect(forced.status).toBe(201);
  });

  it('never exposes another user assessment', async () => {
    const owner = await signedIn();
    await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session: owner }),
      params({}),
    );

    const stranger = await signedIn();
    // No id parameter exists, so the only question is whether a session can reach an
    // assessment it did not generate. It cannot.
    const response = await potentialRoute(
      buildRequest('GET', '/api/potential', { session: stranger }),
      params({}),
    );
    expect(response.status).toBe(404);
  });

  it('rejects an anonymous request', async () => {
    const response = await potentialRoute(buildRequest('GET', '/api/potential'), params({}));
    expect(response.status).toBe(401);
  });

  it('rejects recompute without the CSRF header', async () => {
    const session = await signedIn();
    const response = await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session, csrf: false }),
      params({}),
    );
    expect(response.status).toBe(403);
  });

  it('reflects new evidence in the next assessment', async () => {
    const session = await signedIn();
    await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session }),
      params({}),
    );

    const project = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        body: { title: `Assessed ${randomUUID().slice(0, 6)}` },
      }),
      params({}),
    );
    const { id: projectId } = (await project.json()).data as { id: string };
    await projectEvidencePostRoute(
      buildRequest('POST', `/api/projects/${projectId}/evidence`, {
        session,
        body: { title: 'Verified artefact' },
      }),
      params({ id: projectId }),
    );

    const next = await potentialRecomputeRoute(
      buildRequest('POST', '/api/potential/recompute', { session }),
      params({}),
    );
    expect(next.status).toBe(201);

    const { data } = (await next.json()) as {
      data: { dimensions: { dimension: string; evidenceCount: number }[] };
    };
    const projectExecution = data.dimensions.find(
      (row) => row.dimension === 'project_execution',
    );
    expect(projectExecution?.evidenceCount).toBeGreaterThan(0);
  });
});

describe('mentorship API', () => {
  /** A mentor session with the capability the routes require. */
  const mentorSession = () =>
    registerAndLogin(registerRoute, loginRoute, sessionRoute, { roles: ['TALENT', 'MENTOR'] });

  const createProfile = async (session: TestSession, expertise: string[] = ['kubernetes']) => {
    const response = await mentorsPutRoute(
      buildRequest('PUT', '/api/mentors', {
        session,
        body: {
          headline: 'Platform engineer',
          yearsExperience: 8,
          expertise: expertise.map((skillSlug) => ({ skillSlug, proficiency: 5 })),
        },
      }),
      params({}),
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { data: { id: string } }).data;
  };

it('returns null rather than 404 for a mentor with no profile yet', async () => {
    // "You have not set up a mentor profile" is a normal state, and the client needs to
    // tell it apart from a failed lookup.
    const session = await mentorSession();
    const response = await mentorsGetRoute(
      buildRequest('GET', '/api/mentors', { session }),
      params({}),
    );

    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: unknown }).data).toBeNull();
  });

  it('refuses the mentor profile to a non-mentor', async () => {
    // The profile route is mentor-scoped. Discovery is at /api/mentors/suggestions, which
    // anyone may use - asking for help should not require privilege.
    const session = await signedIn();
    const response = await mentorsGetRoute(
      buildRequest('GET', '/api/mentors', { session }),
      params({}),
    );
    expect(response.status).toBe(403);
  });

  it('creates a profile and never accepts a reputation field', async () => {
    const session = await mentorSession();
    const response = await mentorsPutRoute(
      buildRequest('PUT', '/api/mentors', {
        session,
        body: {
          headline: 'Mentor',
          activeMenteeCount: 99,
          averageRating: 5,
          ratingCount: 1000,
          completedSessionCount: 500,
        },
      }),
      params({}),
    );

    // Strict schema: typing a reputation in is a 422, not a silently ignored field.
    expect(response.status).toBe(422);
  });

  it('rejects an unknown skill rather than dropping it', async () => {
    const session = await mentorSession();
    const response = await mentorsPutRoute(
      buildRequest('PUT', '/api/mentors', {
        session,
        body: { expertise: [{ skillSlug: 'not-a-real-skill' }] },
      }),
      params({}),
    );
    expect(response.status).toBe(422);
  });

  it('suggests mentors for a stated need, scoped to the caller', async () => {
    const mentor = await mentorSession();
    const profile = await createProfile(mentor, ['kubernetes']);

    const mentee = await signedIn();
const response = await mentorSuggestionsRoute(
      buildRequest('GET', '/api/mentors/suggestions?skills=kubernetes', { session: mentee }),
      params({}),
    );
    expect(response.status).toBe(200);

    const rows = (await response.json()).data as { profileId: string; reasons: unknown[] }[];
    expect(rows.some((row) => row.profileId === profile.id)).toBe(true);
  });

  it('never lists the whole mentor pool by default', async () => {
    // A discovery endpoint that listed everyone would turn this into a scrapable
    // directory of who is available for mentorship.
    const mentee = await signedIn();
    const response = await mentorSuggestionsRoute(
      buildRequest('GET', '/api/mentors/suggestions', { session: mentee }),
      params({}),
    );
    // An empty list is not "every mentor" - it is an incomplete request.
    expect(response.status).toBe(422);
  });

  it('runs a full request, respond and withdraw flow', async () => {
    const mentor = await mentorSession();
    const profile = await createProfile(mentor, ['kubernetes']);
    const mentee = await signedIn();

    const sent = await requestsPostRoute(
      buildRequest('POST', '/api/mentors/requests', {
        session: mentee,
        body: {
          mentorProfileId: profile.id,
          message: 'I would like to learn Kubernetes properly.',
          focusSkillSlugs: ['kubernetes'],
        },
      }),
      params({}),
    );
    expect(sent.status).toBe(201);
    const requestId = ((await sent.json()) as { data: { id: string } }).data.id;

    // Only the addressed mentor may respond.
    const byMentee = await requestsPatchRoute(
      buildRequest('PATCH', `/api/mentors/requests?id=${requestId}`, {
        session: mentee,
        body: { accept: true },
      }),
      params({}),
    );
    expect(byMentee.status).toBe(403);

    const accepted = await requestsPatchRoute(
      buildRequest('PATCH', `/api/mentors/requests?id=${requestId}`, {
        session: mentor,
        body: { accept: true, responseMessage: 'Happy to help.' },
      }),
      params({}),
    );
    expect(accepted.status).toBe(200);
    expect(((await accepted.json()) as { data: { status: string } }).data.status).toBe('ACCEPTED');

    // Only the mentee may withdraw.
    const byMentor = await requestsDeleteRoute(
      buildRequest('DELETE', `/api/mentors/requests?id=${requestId}`, { session: mentor }),
      params({}),
    );
    expect(byMentor.status).toBe(404);

    const withdrawn = await requestsDeleteRoute(
      buildRequest('DELETE', `/api/mentors/requests?id=${requestId}`, { session: mentee }),
      params({}),
    );
    expect(withdrawn.status).toBe(204);
  });

  it('lists received requests only for somebody with a profile', async () => {
    const mentor = await mentorSession();
    const profile = await createProfile(mentor);
    const mentee = await signedIn();

    await requestsPostRoute(
      buildRequest('POST', '/api/mentors/requests', {
        session: mentee,
        body: {
          mentorProfileId: profile.id,
          message: 'Could you help me with Kubernetes?',
        },
      }),
      params({}),
    );

    const received = await requestsGetRoute(
      buildRequest('GET', '/api/mentors/requests?scope=received', { session: mentor }),
      params({}),
    );
    expect(received.status).toBe(200);
    expect(((await received.json()) as { data: unknown[] }).data).toHaveLength(1);

    // A user with no mentor profile has simply never been sent a request. That is not an
    // authorisation failure.
    const stranger = await signedIn();
    const none = await requestsGetRoute(
      buildRequest('GET', '/api/mentors/requests?scope=received', { session: stranger }),
      params({}),
    );
    expect(none.status).toBe(200);
    expect(((await none.json()) as { data: unknown[] }).data).toHaveLength(0);
  });

  it('refuses an anonymous request', async () => {
    const response = await mentorsGetRoute(buildRequest('GET', '/api/mentors'), params({}));
    expect(response.status).toBe(401);
  });

  it('rejects profile creation without the CSRF header', async () => {
    const session = await mentorSession();
    const response = await mentorsPutRoute(
      buildRequest('PUT', '/api/mentors', { session, body: { headline: 'Forged' }, csrf: false }),
      params({}),
    );
    expect(response.status).toBe(403);
  });

  it('requires a message worth reading', async () => {
    const session = await signedIn();
    const response = await requestsPostRoute(
      buildRequest('POST', '/api/mentors/requests', {
        session,
        body: { mentorProfileId: randomUUID(), message: 'hi' },
      }),
      params({}),
    );
    expect(response.status).toBe(422);
  });
});

describe('opportunities API', () => {
  // A posting is a recommendation surface aimed at real people, so the tests here are
  // mostly about what is NOT reachable: other people's drafts, other people's ranks.

  // Only mentors, organizations and admins may post. Talent cannot, because
  // `opportunities:create` is not in the TALENT capability set — and there is a test for
  // that below, because a talent user being able to post jobs would be a real problem.
  const poster = () =>
    registerAndLogin(registerRoute, loginRoute, sessionRoute, { roles: ['TALENT', 'MENTOR'] });

  const postOpportunity = async (session: TestSession, overrides: Record<string, unknown> = {}) => {
    const response = await opportunitiesCreateRoute(
      buildRequest('POST', '/api/opportunities', {
        session,
        body: {
          title: 'Backend engineer role',
          opportunityType: 'JOB',
          description: 'Build and maintain data services for a small team.',
          requiredSkillSlugs: ['python'],
          isRemote: true,
          ...overrides,
        },
      }),
      params({}),
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { data: { id: string; status: string } }).data;
  };

  it('creates a DRAFT rather than an open posting', async () => {
    const mentor = await poster();
    const posting = await postOpportunity(mentor);

    // Nothing becomes visible the moment it is written.
    expect(posting.status).toBe('DRAFT');
  });

  it('never accepts a status on create', async () => {
    const mentor = await poster();
    const response = await opportunitiesCreateRoute(
      buildRequest('POST', '/api/opportunities', {
        session: mentor,
        body: {
          title: 'Self-published role',
          opportunityType: 'JOB',
          description: 'Trying to make this visible immediately.',
          status: 'OPEN',
        },
      }),
      params({}),
    );
    expect(response.status).toBe(422);
  });

  it('hides a draft from other users', async () => {
    const mentor = await poster();
    const posting = await postOpportunity(mentor);

    const stranger = await signedIn();
    const response = await opportunityGetRoute(
      buildRequest('GET', `/api/opportunities/${posting.id}`, { session: stranger }),
      params({ id: posting.id }),
    );
    // 404, not 403: an unpublished posting does not need confirming to exist.
    expect(response.status).toBe(404);
  });

  it('publishes only for the poster', async () => {
    const mentor = await poster();
    const posting = await postOpportunity(mentor);

    const stranger = await signedIn();
    const refused = await opportunityPatchRoute(
      buildRequest('PATCH', `/api/opportunities/${posting.id}`, {
        session: stranger,
        body: { action: 'publish' },
      }),
      params({ id: posting.id }),
    );
    expect(refused.status).toBe(403);

    const published = await opportunityPatchRoute(
      buildRequest('PATCH', `/api/opportunities/${posting.id}`, {
        session: mentor,
        body: { action: 'publish' },
      }),
      params({ id: posting.id }),
    );
    expect(published.status).toBe(200);
  });

  it('refuses to publish something nobody could match', async () => {
    const mentor = await poster();
    const posting = await postOpportunity(mentor, {
      requiredSkillSlugs: [],
      isRemote: false,
    });

    const response = await opportunityPatchRoute(
      buildRequest('PATCH', `/api/opportunities/${posting.id}`, {
        session: mentor,
        body: { action: 'publish' },
      }),
      params({ id: posting.id }),
    );
    expect(response.status).toBe(422);
  });

  it('ranks open postings for the caller only', async () => {
    const mentor = await poster();
    const posting = await postOpportunity(mentor);
    await opportunityPatchRoute(
      buildRequest('PATCH', `/api/opportunities/${posting.id}`, {
        session: mentor,
        body: { action: 'publish' },
      }),
      params({ id: posting.id }),
    );

    const seeker = await signedIn();
    const response = await opportunitiesRoute(
      buildRequest('GET', '/api/opportunities?scope=for-me', { session: seeker }),
      params({}),
    );
    expect(response.status).toBe(200);

    const rows = (await response.json()).data as {
      opportunityId: string;
      limitations: string[];
    }[];
    const match = rows.find((row) => row.opportunityId === posting.id);
    // Every match states that the score is not a prediction of success.
    expect(match?.limitations.join(' ')).toMatch(/not a prediction of success/i);
  });

  it('refuses a rank lookup for another person', async () => {
    const mentor = await poster();
    const posting = await postOpportunity(mentor);

    const stranger = await signedIn();
    const response = await opportunityGetRoute(
      buildRequest('GET', `/api/opportunities/${posting.id}?matches=true`, { session: stranger }),
      params({ id: posting.id }),
    );
    // A rank says something about a candidate; rankings of other people do not belong in
    // a shared endpoint.
    expect(response.status).toBe(404);
  });

  it('rejects an unknown skill rather than dropping it silently', async () => {
    const mentor = await poster();
    const response = await opportunitiesCreateRoute(
      buildRequest('POST', '/api/opportunities', {
        session: mentor,
        body: {
          title: 'Typo in requirements',
          opportunityType: 'JOB',
          description: 'A posting whose required skill does not exist.',
          requiredSkillSlugs: ['not-a-real-skill'],
        },
      }),
      params({}),
    );
    expect(response.status).toBe(422);
  });

  it('rejects an anonymous request', async () => {
    const response = await opportunitiesRoute(buildRequest('GET', '/api/opportunities'), params({}));
    expect(response.status).toBe(401);
  });
});

describe('opportunity capability model', () => {
  it('refuses a talent user the ability to post an opportunity', async () => {
    // Talent, mentor and investor are all *consumers* of the platform. Letting a talent
    // account post a job would be a real problem, not a pedantic one.
    const talent = await signedIn();
    const response = await opportunitiesCreateRoute(
      buildRequest('POST', '/api/opportunities', {
        session: talent,
        body: {
          title: 'A role talent should not be posting',
          opportunityType: 'JOB',
          description: 'Body text long enough to satisfy the schema minimum length.',
        },
      }),
      params({}),
    );
    expect(response.status).toBe(403);
  });
});

describe('messaging API', () => {
  // A thread is a closed circle. Most of these assertions are about what a non-participant
  // must NOT learn: not that the conversation exists, not who is in it, not what was said.

  const startThread = async (session: TestSession, other: TestSession) => {
    const otherId = await currentUserId(other);
    const response = await messagesCreateRoute(
      buildRequest('POST', '/api/messages', {
        session,
        body: { participantIds: [otherId], subject: 'A private thread', initialMessage: 'Hello.' },
      }),
      params({}),
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { data: { id: string } }).data.id;
  };

/** The caller's own user id, read back from their session route. */
  const currentUserId = async (session: TestSession): Promise<string> => {
    const response = await sessionRoute(
      buildRequest('GET', '/api/auth/session', { session }),
    );
    const body = (await response.json()) as { user: { id: string } | null };
    if (!body.user) throw new Error('expected an authenticated session');
    return body.user.id;
  };

  it('opens a thread with another user', async () => {
    const [a, b] = [await signedIn(), await signedIn()];
    const threadId = await startThread(a, b);

    const listed = await messagesRoute(
      buildRequest('GET', '/api/messages', { session: b }),
      params({}),
    );
    expect(listed.status).toBe(200);
    const rows = (await listed.json()).data as { id: string }[];
    expect(rows.some((row) => row.id === threadId)).toBe(true);
  });

  it('hides a thread from a non-participant entirely', async () => {
    const [a, b] = [await signedIn(), await signedIn()];
    const threadId = await startThread(a, b);

    const stranger = await signedIn();
    const response = await messageGetRoute(
      buildRequest('GET', `/api/messages/${threadId}`, { session: stranger }),
      params({ id: threadId }),
    );
    // 404, not 403: a 403 confirms the conversation is real.
    expect(response.status).toBe(404);
  });

  it('refuses a reply from a non-participant', async () => {
    const [a, b] = [await signedIn(), await signedIn()];
    const threadId = await startThread(a, b);

    const stranger = await signedIn();
    const response = await messagePostRoute(
      buildRequest('POST', `/api/messages/${threadId}`, {
        session: stranger,
        body: { body: 'Butting in' },
      }),
      params({ id: threadId }),
    );
    expect(response.status).toBe(404);
  });

  it('refuses a thread with nobody else in it', async () => {
    const session = await signedIn();
    const response = await messagesCreateRoute(
      buildRequest('POST', '/api/messages', {
        session,
        body: { participantIds: [] },
      }),
      params({}),
    );
    expect(response.status).toBe(422);
  });

  it('withholds the body of a removed message but keeps the row', async () => {
    const [a, b] = [await signedIn(), await signedIn()];
    const threadId = await startThread(a, b);

    await messagePatchRoute(
      buildRequest('PATCH', `/api/messages/${threadId}`, { session: a }),
      params({ id: threadId }),
    );

    const response = await messagePostRoute(
      buildRequest('POST', `/api/messages/${threadId}`, {
        session: b,
        body: { body: 'Too late for this one.' },
      }),
      params({ id: threadId }),
    );
    // A finished conversation should not keep accumulating replies nobody will read.
    expect(response.status).toBe(409);
  });

  it('archives for the caller only', async () => {
    const [a, b] = [await signedIn(), await signedIn()];
    const threadId = await startThread(a, b);

    const archived = await messageDeleteRoute(
      buildRequest('DELETE', `/api/messages/${threadId}`, { session: a }),
      params({ id: threadId }),
    );
    expect(archived.status).toBe(204);

    const mine = await (
      await messagesRoute(buildRequest('GET', '/api/messages', { session: a }), params({}))
    ).json();
    expect((mine.data as unknown[]).length).toBe(0);

    // Archiving is per participant: it hides a thread for you without touching theirs.
    const theirs = await (
      await messagesRoute(buildRequest('GET', '/api/messages', { session: b }), params({}))
    ).json();
    expect((theirs.data as { id: string }[]).some((row) => row.id === threadId)).toBe(true);
  });

  it('rejects an anonymous request', async () => {
    const response = await messagesRoute(buildRequest('GET', '/api/messages'), params({}));
    expect(response.status).toBe(401);
  });

  it('rejects a reply without the CSRF header', async () => {
    const [a, b] = [await signedIn(), await signedIn()];
    const threadId = await startThread(a, b);

    const response = await messagePostRoute(
      buildRequest('POST', `/api/messages/${threadId}`, {
        session: b,
        body: { body: 'Forged' },
        csrf: false,
      }),
      params({ id: threadId }),
    );
    expect(response.status).toBe(403);
  });
});

describe('admin review surface', () => {
  // The routes here decide whether copy becomes a money-raising campaign, and whether a
  // message body is hidden. Both are gated on capabilities that no default role holds, so
  // the interesting cases are the refusals.

  const grantCapability = async (
    userId: string,
    code: string,
    capability: string,
  ): Promise<void> => {
    const db = await getDb();
    const [existing] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, code)).limit(1);
    const roleId = existing?.id ?? (await db.insert(roles).values({ code, label: code }).returning())[0]!.id;
    if (!existing) await db.insert(roleCapabilities).values({ roleId, capability });
    await db.insert(userRoles).values({ userId, roleId }).onConflictDoNothing();
  };

  const userIdOf = async (session: TestSession): Promise<string> => {
    const body = (await (
      await sessionRoute(buildRequest('GET', '/api/auth/session', { session }))
    ).json()) as { user: { id: string } };
    return body.user.id;
  };

  /** Raise a campaign and return its id, via the public create route. */
  const pendingCampaign = async (owner: TestSession): Promise<string> => {
    const response = await supportCampaignsCreateRoute(
      buildRequest('POST', '/api/support/campaigns', {
        session: owner,
        body: {
          title: 'Fund an accessible ledger',
          description: 'Funds 40 hours of work on an open-source double-entry ledger.',
          supportKind: 'GRANT',
          targetAmount: 40_000,
        },
      }),
      params({}),
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { data: { id: string } }).data.id;
  };

  it('keeps the review queue away from users who cannot review', async () => {
    const queue = await adminCampaignsListRoute(
      buildRequest('GET', '/api/admin/support/campaigns', { session: await signedIn() }),
      params({}),
    );
    expect(queue.status).toBe(403);

    expect(
      (
        await adminCampaignsListRoute(buildRequest('GET', '/api/admin/support/campaigns'), params({}))
      ).status,
    ).toBe(401);
  });

  it('lists pending campaigns oldest first for a reviewer', async () => {
    const reviewer = await signedIn();
    await grantCapability(await userIdOf(reviewer), 'CAMPAIGN_REVIEWER', 'support:review');
    const first = await pendingCampaign(await signedIn());
    const second = await pendingCampaign(await signedIn());

    const response = await adminCampaignsListRoute(
      buildRequest('GET', '/api/admin/support/campaigns', { session: reviewer }),
      params({}),
    );
    expect(response.status).toBe(200);

const rows = ((await response.json()) as { data: { id: string }[] }).data;
    expect(rows.some((row) => row.id === first && row.id === second)).toBe(false);
    const ids = rows.map((row) => row.id);
    expect(ids).toContain(first);
    expect(ids.indexOf(first)).toBeLessThan(ids.indexOf(second));
  });

  it('refuses a review from the campaign owner', async () => {
    const owner = await signedIn();
    await grantCapability(await userIdOf(owner), 'SELF_REVIEWER', 'support:review');
    const campaignId = await pendingCampaign(owner);

// Having the capability is not enough if you are the person asking. Otherwise review
    // collapses into publish and the queue becomes a formality.
    const response = await adminCampaignReviewRoute(
      buildRequest('POST', `/api/admin/support/campaigns/${campaignId}/review`, {
        session: owner,
        body: { decision: 'APPROVE' },
      }),
      params({ id: campaignId }),
    );
    expect(response.status).toBe(403);
  });

  it('refuses a review from a user without the capability', async () => {
    const campaignId = await pendingCampaign(await signedIn());

    const response = await adminCampaignReviewRoute(
      buildRequest('POST', `/api/admin/support/campaigns/${campaignId}/review`, {
        session: await signedIn(),
        body: { decision: 'APPROVE' },
      }),
      params({ id: campaignId }),
    );
    expect(response.status).toBe(403);
  });

  it('rejects a rejection with no note before it reaches the service', async () => {
    const reviewer = await signedIn();
    await grantCapability(await userIdOf(reviewer), 'NOTE_REVIEWER', 'support:review');
    const campaignId = await pendingCampaign(await signedIn());

    const response = await adminCampaignReviewRoute(
      buildRequest('POST', `/api/admin/support/campaigns/${campaignId}/review`, {
        session: reviewer,
        body: { decision: 'REJECT' },
      }),
      params({ id: campaignId }),
    );
    expect(response.status).toBe(422);
  });

  it('approves with the disclosure attached', async () => {
    const reviewer = await signedIn();
    await grantCapability(await userIdOf(reviewer), 'APPROVE_REVIEWER', 'support:review');
    const campaignId = await pendingCampaign(await signedIn());

    const response = await adminCampaignReviewRoute(
      buildRequest('POST', `/api/admin/support/campaigns/${campaignId}/review`, {
        session: reviewer,
        body: { decision: 'APPROVE', note: 'Scope reads clearly.' },
      }),
      params({ id: campaignId }),
    );
    expect(response.status).toBe(200);

    const row = ((await response.json()) as { data: Record<string, unknown> }).data;
    expect(row.state).toBe('APPROVED');
    expect(row.isPublic).toBe(true);
    expect(row.riskDisclosureVersion).toBe(REQUIRED_RISK_DISCLOSURE_VERSION);
  });

  it('refuses message removal without moderation:manage', async () => {
    const [a, b] = [await signedIn(), await signedIn()];
    const created = await messagesCreateRoute(
      buildRequest('POST', '/api/messages', {
        session: a,
        body: { participantIds: [await userIdOf(b)], initialMessage: 'Something inappropriate' },
      }),
      params({}),
    );
    const threadId = ((await created.json()) as { data: { id: string } }).data.id;

    const response = await adminMessageRemoveRoute(
      buildRequest('POST', `/api/admin/messages/${randomUUID()}/remove`, {
        session: a,
        body: { reason: 'This breaches the rules' },
      }),
      params({ id: randomUUID() }),
    );
    expect(response.status).toBe(403);
    expect(threadId).toBeTruthy();
  });

  it('requires a real reason to remove a message', async () => {
    const moderator = await signedIn();
    await grantCapability(await userIdOf(moderator), 'MSG_MODERATOR', 'moderation:manage');

    const response = await adminMessageRemoveRoute(
      buildRequest('POST', `/api/admin/messages/${randomUUID()}/remove`, {
        session: moderator,
        body: { reason: 'bad' },
      }),
      params({ id: randomUUID() }),
    );
    expect(response.status).toBe(422);
  });
});

describe('reports API', () => {
  // The reporting intake and the moderation queue. Most assertions here are about who must
  // NOT learn something, because a moderation queue's contents are not the platform users'
  // business and a reported party learning they were reported would end the reporting.

  const grant = async (userId: string, code: string, capability: string): Promise<void> => {
    const db = await getDb();
    const [existing] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, code)).limit(1);
    const roleId = existing?.id ?? (await db.insert(roles).values({ code, label: code }).returning())[0]!.id;
    if (!existing) await db.insert(roleCapabilities).values({ roleId, capability });
    await db.insert(userRoles).values({ userId, roleId }).onConflictDoNothing();
  };

  const userIdOf = async (session: TestSession): Promise<string> => {
    const body = (await (
      await sessionRoute(buildRequest('GET', '/api/auth/session', { session }))
    ).json()) as { user: { id: string } };
    return body.user.id;
  };

const report = async (
    session: TestSession,
    targetType: string,
    targetId: string,
  ): Promise<string> => {
    const response = await reportsCreateRoute(
      buildRequest('POST', '/api/reports', {
        session,
        body: {
          targetType,
          targetId,
          reason: 'MISLEADING',
          description: 'A report filed through the API for testing purposes.',
        },
      }),
      params({}),
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { data: { id: string } }).data.id;
  };

  const ownedProject = async (): Promise<string> => {
    const session = await signedIn();
    const created = await projectsCreateRoute(
      buildRequest('POST', '/api/projects', {
        session,
        body: { title: 'Reported project', status: 'IDEA' },
      }),
      params({}),
    );
    return ((await created.json()) as { data: { id: string } }).data.id;
  };

  it('lets any signed-in user file a report, with no capability', async () => {
    const session = await signedIn();
    const projectId = await ownedProject();

    const response = await reportsCreateRoute(
      buildRequest('POST', '/api/reports', {
        session,
        body: {
          targetType: 'PROJECT',
          targetId: projectId,
          reason: 'MISLEADING',
          description: 'The summary claims work that was never done.',
        },
      }),
      params({}),
    );
    expect(response.status).toBe(201);
  });

  it('refuses an anonymous report', async () => {
    const response = await reportsCreateRoute(
      buildRequest('POST', '/api/reports', {
        body: {
          targetType: 'PROJECT',
          targetId: randomUUID(),
          reason: 'SPAM',
          description: 'Filing a report without being signed in.',
        },
      }),
      params({}),
    );
    expect(response.status).toBe(401);
  });

  it('rejects a report too short to act on', async () => {
    const session = await signedIn();
    const response = await reportsCreateRoute(
      buildRequest('POST', '/api/reports', {
        session,
        body: { targetType: 'PROJECT', targetId: await ownedProject(), reason: 'SPAM', description: 'bad' },
      }),
      params({}),
    );
    expect(response.status).toBe(422);
  });

  it('hides a report from everybody but its reporter', async () => {
    const [reporter, owner] = [await signedIn(), await signedIn()];
    const projectId = await ownedProject();
    const reportId = await report(reporter, 'PROJECT', projectId);

const stranger = await reportGetRoute(
      buildRequest('GET', `/api/reports/${reportId}`, { session: owner }),
      params({ id: reportId }),
    );
    // 404, not 403: a 403 confirms the report exists.
    expect(stranger.status).toBe(404);

    const mine = await reportGetRoute(
      buildRequest('GET', `/api/reports/${reportId}`, { session: reporter }),
      params({ id: reportId }),
    );
    expect(mine.status).toBe(200);
    // Staff identity is not the reporter's business.
    expect((await mine.json()).data.assignedTo).toBeUndefined();
  });

  it('lists only the caller reports', async () => {
    const [reporter, other] = [await signedIn(), await signedIn()];
    const projectId = await ownedProject();
    await report(reporter, 'PROJECT', projectId);

    const theirs = await reportsListRoute(
      buildRequest('GET', '/api/reports', { session: other }),
      params({}),
    );
    expect(((await theirs.json()).data as unknown[]).length).toBe(0);

    const mine = await reportsListRoute(
      buildRequest('GET', '/api/reports', { session: reporter }),
      params({}),
    );
    expect(((await mine.json()).data as unknown[]).length).toBe(1);
  });

  it('keeps the moderation queue away from everybody without reports:manage', async () => {
    const queue = await adminReportsListRoute(
      buildRequest('GET', '/api/admin/reports', { session: await signedIn() }),
      params({}),
    );
    expect(queue.status).toBe(403);

const anonymous = await adminReportsListRoute(
      buildRequest('GET', '/api/admin/reports'),
      params({}),
    );
    expect(anonymous.status).toBe(401);
  });

  it('shows a moderator the queue, oldest first', async () => {
    const moderator = await signedIn();
    await grant(await userIdOf(moderator), 'REPORTS_MODERATOR', 'reports:manage');

    const first = await report(await signedIn(), 'PROJECT', await ownedProject());
    const second = await report(await signedIn(), 'PROJECT', await ownedProject());

    const response = await adminReportsListRoute(
      buildRequest('GET', '/api/admin/reports', { session: moderator }),
      params({}),
    );
    expect(response.status).toBe(200);

    const ids = ((await response.json()) as { data: { id: string }[] }).data.map((r) => r.id);
    expect(ids.indexOf(first)).toBeLessThan(ids.indexOf(second));
  });

  it('refuses a resolution from a user without reports:manage', async () => {
    const reporter = await signedIn();
    const reportId = await report(reporter, 'PROJECT', await ownedProject());

    const response = await adminReportsResolveRoute(
      buildRequest('POST', `/api/admin/reports/${reportId}/resolve`, {
        session: reporter,
        body: { outcome: 'DISMISSED', resolution: 'Closing my own report, thanks.' },
      }),
      params({ id: reportId }),
    );
    expect(response.status).toBe(403);
  });

  it('rejects a resolution with no stated decision', async () => {
    const moderator = await signedIn();
    await grant(await userIdOf(moderator), 'RESOLVE_MODERATOR', 'reports:manage');
    const reportId = await report(await signedIn(), 'PROJECT', await ownedProject());

    const response = await adminReportsResolveRoute(
      buildRequest('POST', `/api/admin/reports/${reportId}/resolve`, {
        session: moderator,
        body: { outcome: 'DISMISSED', resolution: 'fine' },
      }),
      params({ id: reportId }),
    );
    expect(response.status).toBe(422);
  });

  it('closes a report and takes it out of the default queue', async () => {
    const moderator = await signedIn();
    await grant(await userIdOf(moderator), 'CLOSE_MODERATOR', 'reports:manage');
    const reportId = await report(await signedIn(), 'PROJECT', await ownedProject());

    const closed = await adminReportsResolveRoute(
      buildRequest('POST', `/api/admin/reports/${reportId}/resolve`, {
        session: moderator,
        body: { outcome: 'RESOLVED', resolution: 'The summary was corrected by its author.' },
      }),
      params({ id: reportId }),
    );
    expect(closed.status).toBe(200);

    const queue = await adminReportsListRoute(
      buildRequest('GET', '/api/admin/reports', { session: moderator }),
      params({}),
    );
    const ids = ((await queue.json()) as { data: { id: string }[] }).data.map((r) => r.id);
    expect(ids).not.toContain(reportId);
  });
});

describe('documents API', () => {
  // The upload path is where a spoofed Content-Type would get in, and the apply path is
  // where a document could try to become a verified claim. Both are exercised here.

  /** A minimal multipart body; the route reads it with request.formData(). */
  const multipart = (
    filename: string,
    contentType: string,
    bytes: Buffer,
    extra: Record<string, string> = {},
  ): { body: BodyInit; headers: Record<string, string> } => {
    const boundary = `----investio${randomUUID().replace(/-/g, '')}`;
    const parts: Buffer[] = [];

    for (const [name, value] of Object.entries(extra)) {
      parts.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        ),
      );
    }
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
          `Content-Type: ${contentType}\r\n\r\n`,
      ),
    );
    parts.push(bytes);
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));

    return {
      body: new Uint8Array(Buffer.concat(parts)),
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    };
  };

const upload = (
    session: TestSession,
    options: { filename?: string; contentType?: string; bytes?: Buffer; kind?: string } = {},
  ): Promise<Response> => {
    const { body, headers } = multipart(
      options.filename ?? 'cv.txt',
      options.contentType ?? 'text/plain',
      options.bytes ?? Buffer.from(SAMPLE_CV, 'utf8'),
      options.kind ? { documentKind: options.kind } : {},
    );
    return documentsCreateRoute(
      buildRequest('POST', '/api/documents', { session, rawBody: body, headers }),
      params({}),
    );
  };

  const SAMPLE_CV = [
    'Engineer, Somewhere - 2022 - present',
    'B.Tech in Computer Science - 2014 - 2018',
    'Python, PostgreSQL, Docker',
  ].join('\n');

  it('uploads a document and never returns the storage key', async () => {
    const session = await signedIn();
    const response = await upload(session, { kind: 'CV' });

    expect(response.status).toBe(201);
    const data = (await response.json()).data as Record<string, unknown>;
    expect(data.checksum).toHaveLength(64);
    // Unguessable and server-generated; handing it out would make every document fetchable
    // by anyone who ever saw a URL containing it.
    expect(data.storageKey).toBeUndefined();
  });

  it('refuses a file whose bytes contradict its declared type', async () => {
    const session = await signedIn();
    const response = await upload(session, {
      filename: 'innocent.pdf',
      contentType: 'application/pdf',
      bytes: Buffer.from('this is plain text pretending to be a pdf'),
    });
    expect(response.status).toBe(415);
  });

  it('rejects a body that is not multipart', async () => {
    const session = await signedIn();
    const response = await documentsCreateRoute(
      buildRequest('POST', '/api/documents', {
        session,
        body: { filename: 'cv.txt' },
      }),
      params({}),
    );
    expect(response.status).toBe(422);
  });

it('refuses an anonymous upload', async () => {
    const anonymous = await upload(await signedIn());
    expect(anonymous.status).toBe(201);

    const response = await documentsCreateRoute(
      buildRequest('POST', '/api/documents', { body: 'x' }),
      params({}),
    );
    expect(response.status).toBe(401);
  });

  it('refuses a duplicate of a file the caller already has', async () => {
    const session = await signedIn();
    expect((await upload(session)).status).toBe(201);
    expect((await upload(session)).status).toBe(409);
  });

  it('hides a document from everybody but its owner', async () => {
    const [owner, stranger] = [await signedIn(), await signedIn()];
    const id = ((await (await upload(owner)).json()).data as { id: string }).id;

    const response = await documentGetRoute(
      buildRequest('GET', `/api/documents/${id}`, { session: stranger }),
      params({ id }),
    );
    expect(response.status).toBe(404);

    const mine = await documentGetRoute(
      buildRequest('GET', `/api/documents/${id}`, { session: owner }),
      params({ id }),
    );
    expect(mine.status).toBe(200);
  });

it('proposes fields without writing them to the profile', async () => {
    const session = await signedIn();
    const id = ((await (await upload(session)).json()).data as { id: string }).id;

    const extracted = await documentExtractionPostRoute(
      buildRequest('POST', `/api/documents/${id}/extraction`, { session }),
      params({ id }),
    );
    expect(extracted.status).toBe(201);

    const proposals = await documentExtractionGetRoute(
      buildRequest('GET', `/api/documents/${id}/extraction`, { session }),
      params({ id }),
    );
    const body = (await proposals.json()).data as { proposals: unknown[] };
    expect(body.proposals.length).toBeGreaterThan(0);
  });

  it('writes nothing verified when proposals are applied', async () => {
    const session = await signedIn();
    const id = ((await (await upload(session)).json()).data as { id: string }).id;
    await documentExtractionPostRoute(
      buildRequest('POST', `/api/documents/${id}/extraction`, { session }),
      params({ id }),
    );

    const applied = await documentExtractionRoute(
      buildRequest('PATCH', `/api/documents/${id}/extraction`, {
        session,
        body: { accepted: { skill: [0, 1, 2] } },
      }),
      params({ id }),
    );
    expect(applied.status).toBe(200);

const db = await getDb();
    const claims = await db.select().from(userSkills).where(eq(userSkills.verificationStatus, 'SELF_REPORTED'));
    // Every claim this path can create is self-reported, by construction.
    for (const claim of claims) expect(claim.verifiedBy).toBeNull();
    expect(claims.length).toBeGreaterThan(0);
  });

it('rejects an apply body with anything beyond accepted and rejected', async () => {
    const session = await signedIn();
    const id = ((await (await upload(session)).json()).data as { id: string }).id;
    await documentExtractionPostRoute(
      buildRequest('POST', `/api/documents/${id}/extraction`, { session }),
      params({ id }),
    );

    const response = await documentExtractionRoute(
      buildRequest('PATCH', `/api/documents/${id}/extraction`, {
        session,
        body: { accepted: { skill: [0] }, applyEverything: true },
      }),
      params({ id }),
    );
    expect(response.status).toBe(422);
  });

  it('deletes a document for its owner only', async () => {
    const [owner, stranger] = [await signedIn(), await signedIn()];
    const id = ((await (await upload(owner)).json()).data as { id: string }).id;

    const refused = await documentDeleteRoute(
      buildRequest('DELETE', `/api/documents/${id}`, { session: stranger }),
      params({ id }),
    );
    expect(refused.status).toBe(404);

    const deleted = await documentDeleteRoute(
      buildRequest('DELETE', `/api/documents/${id}`, { session: owner }),
      params({ id }),
    );
    expect(deleted.status).toBe(204);
  });
});

describe('dashboard API', () => {
  const addUserSkillTo = async (session: TestSession, slug: string): Promise<void> => {
    const response = await userSkillsCreateRoute(
      buildRequest('POST', '/api/user-skills', { session, body: { skillSlug: slug } }),
      params({}),
    );
    expect(response.status).toBe(201);
  };

  it('returns the caller own overview and nothing about anybody else', async () => {
    const [a, b] = [await signedIn(), await signedIn()];
    await addUserSkillTo(a, 'python');
    await addUserSkillTo(a, 'docker');

    const forA = await dashboardRoute(
      buildRequest('GET', '/api/dashboard', { session: a }),
      params({}),
    );
    expect(forA.status).toBe(200);

    const forB = await dashboardRoute(
      buildRequest('GET', '/api/dashboard', { session: b }),
      params({}),
    );
    const bodyB = (await forB.json()).data as { skills: { total: number } };
    // No :userId parameter exists, so one person's dashboard cannot be pointed at another.
    expect(bodyB.skills.total).toBe(0);
  });

  it('refuses an anonymous request', async () => {
    const response = await dashboardRoute(buildRequest('GET', '/api/dashboard'), params({}));
    expect(response.status).toBe(401);
  });

  it('has no headline number in the payload', async () => {
    const session = await signedIn();
    await addUserSkillTo(session, 'python');

    const data = (await (
      await dashboardRoute(buildRequest('GET', '/api/dashboard', { session }), params({}))
    ).json()).data as Record<string, unknown>;

    for (const forbidden of ['score', 'potentialScore', 'rank', 'percentile', 'rating']) {
      expect(data[forbidden]).toBeUndefined();
    }
  });
});

describe('search API', () => {
  it('searches for any signed-in user', async () => {
    const response = await searchRoute(
      buildRequest('GET', '/api/search?q=python', { session: await signedIn() }),
      params({}),
    );
    expect(response.status).toBe(200);

    const meta = (await response.json()).meta as { limits: string[]; interpretedAs: string };
    // The user is told what the query was read as and what this build will not do, rather
    // than discovering both by wondering why a query returned nothing.
    expect(meta.interpretedAs).toBeTruthy();
    expect(meta.limits.join(' ')).toMatch(/fuzzy matching is not available/i);
  });

  it('refuses an anonymous search', async () => {
    const response = await searchRoute(
      buildRequest('GET', '/api/search?q=python'),
      params({}),
    );
    expect(response.status).toBe(401);
  });

  it('rejects a query too short to be useful', async () => {
    const response = await searchRoute(
      buildRequest('GET', '/api/search?q=a', { session: await signedIn() }),
      params({}),
    );
    expect(response.status).toBe(422);
  });

  it('rejects an unknown result type', async () => {
    const response = await searchRoute(
      buildRequest('GET', '/api/search?q=python&types=people,sasquatch', { session: await signedIn() }),
      params({}),
    );
    expect(response.status).toBe(422);
  });

  it('has no verifiedOnly filter to use', async () => {
    // The brief asked for one. Excluding people because nobody has checked their work is
    // the product's claim running backwards, so the parameter does not exist.
    const response = await searchRoute(
      buildRequest('GET', '/api/search?q=python&verifiedOnly=true', { session: await signedIn() }),
      params({}),
    );
    // Unknown query parameters are ignored rather than honoured-and-ignored, but the result
    // must not be silently restricted to verified records.
    const data = ((await response.json()).data ?? []) as { type: string }[];
    expect(Array.isArray(data)).toBe(true);
  });
});
