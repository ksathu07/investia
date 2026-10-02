# ADR-0004 — PGlite for development and tests

**Status:** Accepted · **Date:** 2026-10-02

## Context

The machine has the Docker CLI installed but **the daemon is not running**
(`dockerDesktopLinuxEngine` pipe missing). There is therefore no way to assume a local PostgreSQL
server, and a test suite that requires one cannot be run by anyone else either.

The usual fallbacks are both bad:

- **SQLite** would force real Postgres features to be emulated — no real enums, no `jsonb`, no
  `text[]`, no GIN indexes. The schema's most important guarantees *are* those features.
- **Mocking the database** means the tests never exercise the SQL that runs in production. For a
  platform whose credibility rests on computations over its data, that defeats the purpose.

## Decision

Target **PostgreSQL only**, and use **PGlite** (embedded Postgres compiled to WASM) as the dev and
test driver.

`DB_DRIVER=pglite` uses PGlite; `DB_DRIVER=pg` uses node-postgres against a real server. Same schema,
same DDL, same SQL, same migrations — only the connection differs.

## Consequences

- `npm run db:migrate` and `npm test` work immediately on a clean checkout with no external service.
- Tests run against **real Postgres semantics**, so they genuinely validate production SQL.
  `runMigrations()` in the test setup applies the committed migration history, which means the test
  suite also proves the migrations apply cleanly from zero.
- Production is protected from accidents: `src/server/lib/env.ts` **refuses to boot** if
  `NODE_ENV=production` with `DB_DRIVER=pglite`.
- Each test file gets an isolated database directory, so files cannot interfere and a failure cannot
  leave state that hides a real bug.
- Cost: WASM startup adds a few hundred milliseconds per test file, and PGlite is not a substitute
  for testing against a managed Postgres before production release.