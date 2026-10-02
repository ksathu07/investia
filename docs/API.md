# INVESTIO — API

REST over JSON under `/api`. Handlers are thin adapters: **validate → authorize → service → map**.
No business rule lives in a route file.

> **Implementation status:** only the authentication and health modules exist today. The endpoint
> table marks what is live versus planned. Nothing listed as planned is exposed yet — there are no
> placeholder handlers.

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

Unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`) authenticated **only by the session cookie**
must echo the `investio_csrf` cookie in the `X-CSRF-Token` header. Fetch the pair from
`GET /api/auth/session`. Requests bearing an `Authorization` header are exempt — a browser cannot
be tricked into sending a header it does not have.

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
/api/users                    /api/profiles            /api/skills
/api/user-skills              /api/projects            /api/projects/:id/milestones
/api/projects/:id/members     /api/projects/:id/evidence
/api/learning                 /api/assessments         /api/education
/api/experiences              /api/achievements        /api/goals
/api/ai-twin                  /api/potential           /api/opportunities
/api/mentors                  /api/verification        /api/support
/api/notifications            /api/documents           /api/search
/api/admin/*                  /api/messages
```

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