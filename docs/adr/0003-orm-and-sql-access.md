# ADR-0003 — Drizzle ORM for schema and data access

**Status:** Accepted · **Date:** 2026-10-02

## Context

Two requirements pull in opposite directions:

- **Auditability.** Every schema change must be reviewable as SQL. This platform's whole premise is
  that its claims are inspectable, so its schema should be inspectable too.
- **Type safety.** TypeScript strict mode with no escape hatches into `any` at the data boundary.

The Human Potential Engine also needs window functions, CTEs, `tsvector` and GIN indexes — so the
database must be PostgreSQL specifically, not SQLite with emulated features.

## Decision

**Drizzle ORM**, with `drizzle-kit` generating reviewable SQL migrations.

Chosen over Prisma, whose runtime query engine hides the SQL it emits and adds a binary dependency.
Drizzle is SQL-first: the schema *is* TypeScript, the generated migration *is* SQL, and the queries
map closely onto what is written.

## Consequences

- Migration files are committed and diffable; a reviewer sees exactly what a change does.
- Full TypeScript inference from the schema, including `.$inferSelect` / `.$inferInsert`.
- The full Postgres feature set is available (`jsonb`, real enums, `text[]` arrays, partial and GIN
  indexes), which SQLite would have forced us to fake.
- One type concession: both drivers are exposed as a single `Db` type rather than a union, because a
  union would make every Drizzle method call ambiguous to TypeScript and push `any` into the
  codebase. One cast at the construction boundary is strictly safer than dozens downstream.
- Raw SQL goes through `src/server/db/raw.ts`, which normalises driver result shapes once, so
  reporting queries stay readable.
- `sql.raw` is banned in application code; every query is parameterised.