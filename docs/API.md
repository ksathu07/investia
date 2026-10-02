# INVESTIO — API

REST over JSON under `/api`. Handlers are thin adapters: **validate → authorize → service → map**.
No business rule lives in a route file.

> **Implementation status:** the authentication, profile, skills, projects and milestone modules are
> live. Evidence, verification, AI twin, potential, mentorship, opportunities, support,
> notifications, documents, search, admin and messaging are **not implemented** — those routes do
> not exist yet. Nothing listed as planned is stubbed.

---

## Conventions

### Success

```jsonc
// single resource
{ "id": "...", ... }

// list — always paginated
{ "data": [ ... ], "meta": { "total": 120, "page": 1, "pageSize": 20, "pageCount": 6 } }
```

### Errors

One shape, from one mapper. Stack traces, SQL and driver messages never reach the client.

```jsonc
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Invalid request body",
    "details": [{ "path": "email", "message": "Enter a valid email address", "code": "invalid_string" }],
    "requestId": "0f3c…"
  }
}
```

| Code | Status | Meaning |
| --- | --- | --- |
| `BAD_REQUEST` | 400 | Malformed request |
| `UNAUTHENTICATED` | 401 | No valid session |
| `FORBIDDEN` | 403 | Authenticated but not permitted (includes missing CSRF token) |
| `NOT_FOUND` | 404 | Resource absent or not visible to the caller |
| `CONFLICT` | 409 | Uniqueness or state-machine violation |
| `VALIDATION_FAILED` | 422 | Schema validation failure |
| `RATE_LIMITED` | 429 | Quota exceeded; see `Retry-After` |
| `PAYLOAD_TOO_LARGE` | 413 | Upload/body over the cap |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Wrong content type or disallowed file type |
| `AI_UNAVAILABLE` / `AI_OUTPUT_INVALID` / `AI_GROUNDING_FAILED` | 503 / 502 | AI layer failures |
| `INTERNAL` | 500 | Unexpected — generic message only |

`5xx` responses carry a deliberately generic message; the detail is in the structured log,
correlated by `requestId`.

### Headers

| Header | Direction | Purpose |
| --- | --- | --- |
| `x-request-id` | both | Correlation id; also written to `audit_logs.request_id` |
| `x-ratelimit-limit` / `-remaining` / `-reset` | response | Current quota |
| `retry-after` | response (429) | Seconds until the window resets |
| `x-csrf-token` | request | Required on every unsafe method |

### CSRF

Unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`) authenticated **by the session cookie** must echo
the `investio_csrf` cookie in the `X-CSRF-Token` header. Fetch the pair from
`GET /api/auth/session`. Requests bearing an `Authorization` header are exempt — a browser cannot be
tricked into sending a header it does not have.

**Anonymous requests are exempt.** A register or login with no session cookie carries no ambient
authority for an attacker to abuse — they cannot make the victim's browser submit the victim's own
credentials. When a CSRF cookie *is* present it is always verified, so a client that primes one
gets the stricter check for free.

`Origin` must be the app's own origin or allow-listed, and `Sec-Fetch-Site: cross-site` is rejected
on any authenticated mutation.

### Pagination

`?page=` and `?pageSize=` (max 100) on list endpoints, returning `meta`. Cursor pagination will be
used on volatile feeds (notifications, messages) as they are added.

---

## Live endpoints

### `GET /api/health`

Public, never authenticated, never rate-limited. Hand-written rather than routed through the
standard pipeline so it answers even when the pipeline itself is broken.

```jsonc
{
  "status": "ok",              // ok | degraded | failed (503)
  "service": "investio",
  "version": "0.1.0",
  "environment": "development",
  "driver": "pglite",
  "uptimeSeconds": 421,
  "requestId": "…",
  "checks": [
    { "name": "database", "status": "ok", "durationMs": 3 },
    { "name": "ai_provider", "status": "ok", "detail": "heuristic (deterministic, offline)" },
    { "name": "storage", "status": "ok", "durationMs": 1 }
  ]
}
```

### `POST /api/auth/register`

Rate-limited on the `auth` bucket. Creates the user, profile and role rows in **one transaction**,
issues a session and sends a verification email.

```jsonc
// request
{
  "email": "you@example.com",
  "password": "a-strong-passphrase",
  "displayName": "Your Name",
  "handle": "yourhandle",
  "roles": ["TALENT"],          // TALENT | INVESTOR | MENTOR | ORGANIZATION (never ADMIN)
  "acceptTerms": true
}

// 201
{ "userId": "…", "emailVerified": false, "roles": ["TALENT"], "csrfToken": "…" }
```

Rejects unknown fields (`.strict()`), weak passwords, and duplicate email or handle.
`ADMIN` cannot be self-assigned.

### `POST /api/auth/login`

Rate-limited on the `auth` bucket. Returns an identical error for an unknown account and a wrong
password, and locks the account after `LOGIN_MAX_ATTEMPTS` failures.

```jsonc
// request
{ "email": "you@example.com", "password": "a-strong-passphrase" }

// 200
{
  "user": {
    "id": "…", "email": "…", "displayName": "…", "handle": "…",
    "status": "PENDING_VERIFICATION", "emailVerified": false,
    "roles": ["TALENT"],
    "capabilities": ["profile:read:self", "projects:create", "…"]
  },
  "csrfToken": "…"
}
```

Sets `investio_session` (`HttpOnly; SameSite=Lax; Secure` in production) and `investio_csrf`
(readable, so the client can echo it).

### `POST /api/auth/logout`

Requires a session. Revokes the current session row and clears both cookies. The revocation is
recorded in `audit_logs`.

### `GET /api/auth/session`

Always `200` — an anonymous caller is a valid state, not an error. Returns `user: null` plus a CSRF
token when there is no session.

---

## Planned endpoints

These are contract shapes agreed in [INVESTIO_ARCHITECTURE.md](INVESTIO_ARCHITECTURE.md) §6.
**None are implemented yet.**

```
/api/verification        /api/ai-twin              /api/potential
/api/mentors             /api/opportunities        /api/support
/api/notifications       /api/documents            /api/search
/api/admin/*             /api/messages
```

---

## Profile, skills and projects

### `GET|PATCH /api/profiles`

The authenticated user's own profile. There is **no userId in the path or body** — ownership comes
from the session, so there is no identifier here that can be tampered with to edit somebody else.

`PATCH` is a true partial update: omitted fields are untouched, `null` clears a field.

```jsonc
// PATCH
{ "headline": "Building ML triage tools", "bio": null, "interests": ["ai", "healthcare"] }

// 200
{ "data": { "profile": { … }, "completion": { "percent": 62, "nextSteps": [ … ] } } }
```

`verificationStatus` and `profileCompletion` are **absent from the schema**: sending them is a
validation error, not a silently ignored field.

### `GET /api/profiles/privacy` · `PUT /api/profiles/privacy`

Per-section visibility: `PUBLIC | CONNECTIONS | PRIVATE`. `CONTACT` defaults to `PRIVATE`.
A **missing row means "use the default"**, never "visible" — deleting a privacy row cannot expose a
section. `CONNECTIONS` currently behaves as private for everyone but the owner, because there is no
connections graph yet.

### `GET /api/profiles/:handle`

Public profile, filtered by the owner's privacy settings. The payload is assembled **section by
section**; a hidden section is absent entirely rather than sent and hidden by the client.

```jsonc
{
  "data": {
    "handle": "…", "displayName": "…",
    "visibleSections": ["IDENTITY", "PROJECTS", "SKILLS"],
    "identity": { … }, "links": [ … ], "projects": [ … ], "skills": [ … ]
  }
}
```

Contact details are not part of the public read model at all — there is no email field to filter out.

### `/api/education` · `/api/experiences` · `/api/achievements` · `/api/goals`

Each exposes `GET|POST` at the collection and `GET|PATCH|DELETE` at `/:id`. All are scoped to the
session user with no userId parameter anywhere. A row owned by somebody else returns `404`, not
`403` — a `403` would confirm the record exists.

Grades are stored as `numeric` (CGPA values like `8.4/10` must be representable) and are treated
downstream as **one weak, saturating signal**, never as a proxy for potential.

### `GET|POST /api/skills` · `/api/user-skills`

`POST /api/skills` creates a **proposal** with `isApproved = false`; approval is an admin action, so
an unmoderated taxonomy cannot corrupt the joins everything depends on.

`POST /api/user-skills` creates a claim at `SELF_REPORTED`. `level` is user-declared and is never
raised automatically. Evidence counts (projects / assessments / certifications) are recomputed from
real rows after every mutation.

### `GET|POST /api/projects` · `GET|PATCH|DELETE /api/projects/:id`

`:id` accepts a UUID or a slug. Reads return the derived health payload alongside the row, so the
progress figure on screen is the same figure the server computed.

Writes require **ownership** (or admin). Membership is deliberately not enough: a contributor may add
milestones, but only the owner can rewrite the project's evidence.

Setting `status: "COMPLETED"` fails with `422` while any milestone is unfinished, and with `409` for
an illegal transition (`IDEA → COMPLETED`).

### Milestones

| Endpoint | Notes |
| --- | --- |
| `GET …/milestones` | Returns milestones **plus** the recomputed health payload |
| `POST …/milestones` | `orderIndex` defaults to the next free position |
| `PATCH …/milestones/:milestoneId` | State machine + progress range enforced |
| `DELETE …/milestones/:milestoneId` | |
| `POST …/milestones/reorder` | Must list **every** milestone exactly once |

Rejected transitions return `409` with the reason; a progress value inconsistent with the target
status returns `422`. Both explain themselves, because the usual cause of a rejected update is a UI
that does not explain the state machine.

---

## Authorization model

Routes never check roles directly. They declare a capability:

```ts
const route = defineRoute(
  { operationId: 'projects.update', auth: requires('projects:write:own') },
  async ({ auth, params, db }) => { /* auth.userId is guaranteed present */ },
);
```

Ownership is checked separately, which is what prevents IDOR: `projects:write:own` says nothing
about *whose* project, so services call `assertCanOn(context, capability, resource.ownerId)`.

Capabilities live in `src/server/auth/capabilities.ts`; the role → capability mapping is database
data, so a new role is a seed change rather than a code change.