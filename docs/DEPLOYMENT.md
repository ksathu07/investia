# INVESTIO — Deployment

> **Status:** Phase 14 is not implemented. What follows is the operational design, plus exactly what
> is already true today. There is no Dockerfile or CI pipeline yet, and this document does not claim
> otherwise.

---

## 1. Environments

| | Development | Test / CI | Production |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | `test` | `production` |
| `DB_DRIVER` | `pglite` | `pglite` | `pg` (**enforced**) |
| Database | Embedded, `.data/pglite` | Isolated dir per test file | Managed PostgreSQL 15+ |
| `AI_PROVIDER` | `heuristic` | `heuristic` | Configured provider |
| `STORAGE_DRIVER` | `local` | `local` | `s3` (or `local` on a persistent volume) |
| `MAIL_DRIVER` | `console` | `console` | `smtp` |
| `RATE_LIMIT_DRIVER` | `memory` | `memory` | `postgres` (or `memory` for a single instance) |

The environment validator refuses to boot production with `DB_DRIVER=pglite`, a weak or missing
`AUTH_SECRET` / `AUTH_PEPPER`, or `ALLOW_DEMO_SEED=true`. These are hard failures by design.

---

## 2. Configuration

Every variable is documented in `.env.example` with no real values. Secrets live only in the
environment; `.env` is git-ignored.

### Required in production

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `AUTH_SECRET` | ≥ 32 chars, random |
| `AUTH_PEPPER` | ≥ 32 chars, random, distinct from `AUTH_SECRET` |
| `APP_URL` | Canonical HTTPS origin (CSRF origin checks) |
| `CORS_ORIGINS` | Comma-separated allow-list |
| `AI_API_KEY` | Required unless `AI_PROVIDER=heuristic` |
| `SMTP_HOST` | Required when `MAIL_DRIVER=smtp` |
| `STORAGE_URL` / `STORAGE_KEY` / `STORAGE_SECRET` | Required when `STORAGE_DRIVER=s3` |

Rotating `AUTH_SECRET` invalidates all sessions. Rotating `AI_API_KEY` does not affect stored data.

---

## 3. Database migrations in production

```bash
npm run db:generate   # only when the schema changes; output is committed
npm run db:migrate    # apply + seed reference data (idempotent)
npm run db:verify     # assert schema correctness and compliance
```

- Migrations are plain SQL and are applied in order by the drizzle migrator.
- Reference data seeding is idempotent (`ON CONFLICT DO NOTHING`), so running `db:migrate` on every
  deploy is safe.
- `db:migrate` performs a real probe query after applying, so a partially applied migration fails
  the deploy rather than surfacing later.
- **Take a backup before applying.** The migrator does not down-migrate; roll back by restoring the
  backup and deploying the previous application version.

---

## 4. Release gate

A change is not done until all of these pass. `npm run verify` runs the first four.

```bash
npm run typecheck    # tsc --noEmit, strict
npm run lint         # ESLint, zero warnings tolerated
npm test             # unit + integration + API tests
npm run build        # production build
npm run db:verify    # schema, compliance and AI-safety invariants
```

---

## 5. Health and observability

`GET /api/health` is public, unauthenticated and never rate-limited. It returns `200` when healthy
and `503` when a dependency is impaired, with per-check status and duration:

```jsonc
{ "status": "ok", "checks": [
  { "name": "database", "status": "ok", "durationMs": 3 },
  { "name": "ai_provider", "status": "ok", "detail": "deepseek (configured)" },
  { "name": "storage", "status": "ok", "durationMs": 12 }
]}
```

Recommended probes:
- **Liveness**: `GET /api/health` → `200`. Do not restart the process on `503`.
- **Readiness**: `GET /api/health` → `status === "ok"`. Route traffic only when ready, so a
  database blip does not become a flood of 500s.

Structured logs are one JSON object per line: `{ level, time, event, requestId, userId?, route,
durationMs }`. Correlation ids appear in logs, in the `x-request-id` response header, and in
`audit_logs.request_id`, so a user-reported error is traceable end to end.

`ai_runs` is the source of truth for AI cost and latency; `audit_logs` for security and state-change
history; `rate_limit_buckets` for abuse signals.

---

## 6. Planned infrastructure (Phase 14)

- Multi-stage `Dockerfile` (Next.js standalone output, non-root user, no dev dependencies)
- `docker-compose.yml` with PostgreSQL 16 and `pg_trgm` for local parity with production
- CI pipeline: install → typecheck → lint → test → build → `db:verify`
- Database backup/restore runbook and retention policy
- Migration locking for concurrent deploys (advisory lock in the migrate script)
- Deployment checklist and rollback procedure
- Structured error reporting sink

---

## 7. Operational runbooks

### A user is locked out

1. Login attempts lock the account for `LOGIN_LOCKOUT_MINUTES` after `LOGIN_MAX_ATTEMPTS` failures.
   The lock expires automatically.
2. To clear immediately: `update users set failed_login_count = 0, locked_until = null where id = '<userId>';`
3. Find the cause in `audit_logs` (`user.login.failed`) — a burst usually means credential stuffing.

### An account is compromised

1. `update users set status = 'SUSPENDED' where id = '<userId>';` — existing sessions stop resolving
   immediately.
2. Force sign-out everywhere: `revokeAllForUser(db, userId, 'SECURITY')`.
3. Issue a password reset. Completing it revokes all sessions regardless.
4. Review `audit_logs` for the actor, actions and `requestId`s around the incident.

### AI provider is failing or over budget

1. Check `ai_runs` for status, latency and cumulative `cost_usd`.
2. The `heuristic` provider takes over automatically; results are marked `degraded: true` rather
   than failing the request.
3. To switch provider, change `AI_PROVIDER` (and `AI_API_KEY`) and redeploy.

### The database is degraded

1. `GET /api/health` distinguishes a database problem from a storage or AI problem.
2. Stop routing traffic via the readiness probe.
3. Check connection pool saturation (`max` is 20 in production) and slow queries. All list queries
   are index-backed by design; a slow query usually means a new access path was added without one.