# INVESTIO — Database

PostgreSQL is the only supported production engine. The same DDL and the same queries run in
development and CI against **PGlite** (embedded Postgres), so the test suite validates real
production SQL rather than a mock.

Current state: **58 tables · 42 enums · 91 foreign keys · 70 check constraints · 201 indexes**.
Verified automatically by `npm run db:verify`.

---

## Design rules

1. **Postgres-only.** `jsonb`, real enums, `text[]` arrays, GIN indexes, partial indexes and
   window functions are used because they are the right tool — not because they are convenient.
2. **UUID primary keys** (`gen_random_uuid()`), `timestamptz` timestamps everywhere.
3. **Every foreign key is enforced.** `ON DELETE` is chosen per relationship: `CASCADE` for owned
   children, `RESTRICT` where history must not vanish, `SET NULL` for soft references.
4. **Closed state machines are enums.** Illegal states are rejected by the database, not by a
   `switch` statement someone forgot to update.
5. **Check constraints for invariants SQL can express** — percentages in 0–100, money ≥ 0,
   `end > start`, milestone completion requires a timestamp.
6. **Soft state over deletion** for anything a user owns (`is_demo` / `revoked_at` /
   `archived_at`), so audit trails stay intact.
7. **Partial indexes for hot paths** — `WHERE read_at IS NULL`, `WHERE superseded_at IS NULL`.
8. **JSONB only where the shape is genuinely open** (AI outputs, raw extraction payloads).
   Anything filtered, sorted or constrained gets real columns.

---

## Table map

### Identity & access (5)

| Table | Purpose | Key invariants |
| --- | --- | --- |
| `users` | Credentials and account state | `email_normalized` unique, `handle` unique + format check, password lockout counters |
| `roles` | Role catalogue (data, not code) | `code` unique; `is_superuser` only for ADMIN |
| `role_capabilities` | Role → capability mapping | Composite PK; 89 grants seeded |
| `user_roles` | Role assignments | Composite PK; grants are provenance-tracked |
| `sessions` | Server-side sessions | **Only SHA-256 of the token is stored**; absolute + idle expiry; `rotated_from` traces rotation |
| `email_verification_tokens` | Single-use tokens | Hashed; purpose-scoped; `consumed_at` makes replay impossible |

Credentials live on `users` and nowhere else — `profiles` contains no secrets.

### Organisation (2)

`organizations`, `organization_members`. `verified_email_domains` is a `text[]` used to decide
whether an email domain counts as authoritative for the org.

### Profile (7)

`profiles` (1:1 with users, presentation only) · `profile_links` · `profile_privacy` ·
`education` · `experiences` · `achievements` · `goals`

- `education.grade_value` / `grade_scale` are optional and stored only when the user shares them.
  The Potential Engine treats them as **one weak signal** (§ AI_ARCHITECTURE).
- `profile_privacy` is a per-section matrix. A **missing row means "use the default"**, so deleting
  a row can never accidentally expose data.

### Skills (3)

| Table | Notes |
| --- | --- |
| `skills` | Global curated taxonomy: `slug`, `category`, `domain`, `aliases`, `related_slugs`. Normalising this is what makes cross-user intelligence a real index join instead of a text search. |
| `user_skills` | `level` 1–5 is **self-declared** and never auto-upgraded by AI. `evidence_*_count` columns are derived from real rows and recomputed whenever evidence changes, so they cannot drift into fiction. |
| `project_skills` | Normalised project ↔ skill link (`project_skills` GIN-indexed via `talent_index`). |

### Projects (5)

`projects` · `project_members` · `project_milestones` · `project_metrics` · `project_tags`

- Milestones have a unique `(project_id, order_index)` — deterministic sequencing.
- `milestone_progress_percent` and `health_score` on `projects` are **derived**, never typed in.
- `project_metrics` is an append-only time series so "growth over time" charts show real history.

### Learning (3)

`learning_activities` · `certifications` · `assessments`

Learning is **logged, never inferred**: `hours_logged` is the only input to velocity maths.
`assessments` are the strongest objective evidence the platform supports.

### Trust & verification (3+1)

| Table | Notes |
| --- | --- |
| `evidence` | Polymorphic (`subject_type` + `subject_id`) over 11 anchor types. Retained when a claim is edited so disputes can be reconstructed. |
| `verification_records` | **Append-only trust ledger.** A claim's level is "highest APPROVED, non-revoked record" — never a mutable status field. |
| `reports` | Moderation queue; `target_type` polymorphism. |
| `moderation_actions` | Admin actions affecting access, with mandatory reason. |

### AI (5)

| Table | Notes |
| --- | --- |
| `ai_twins` | **Versioned, immutable snapshots** with `context_hash` for idempotent rebuilds. Partial unique index guarantees exactly one current twin per user. |
| `ai_insights` | One row per evidence-grounded claim: `confidence`, `evidence_refs`, `uncertainty`, `explanation`, `limitations[]`, plus a `grounding` audit of what was stripped. |
| `potential_assessments` | The transparency payload: patterns, trajectory, strengths, gaps, next actions. **No composite score column and no prediction column, by design.** |
| `potential_dimension_scores` | Per-dimension `score`, `confidence`, `evidence_count`, and the exact `formula` contributions. Any score can be recomputed from persisted data. |
| `ai_runs` | Telemetry ledger: provider, model, prompt version, tokens, latency, cost, status, refs proposed vs resolved. |

### Mentorship (5)

`mentor_profiles` · `mentor_expertise` · `mentor_requests` · `mentor_sessions` · `mentor_feedback`

`mentor_expertise` joins the shared `skills` taxonomy, so mentor matching is a real index join.
Mentor feedback is the channel that turns a mentor's judgement into citable evidence.

### Opportunities (3)

`opportunities` · `opportunity_matches` · `talent_index`

- `opportunity_matches.match_reasons[]` is the contractual "WHY THIS MATCH EXISTS" from the brief.
  `limitations[]` states what the match does *not* know.
- `talent_index` is a materialised discovery read model with GIN indexes over `skill_slugs` and
  `domains`, refreshed by `recomputeTalentIndex()`.

### Support / capital (5)

| Table | Notes |
| --- | --- |
| `support_campaigns` | `support_kind` includes an explicit `FINANCIAL_INVESTMENT_DISABLED` state. |
| `support_milestones` | Release conditions; `required_project_milestone_id` ties release to evidenced work. |
| `support_contributions` | Monetary **and** in-kind. `provider_ref` / `idempotency_key` unique indexes make webhook retries and double submission safe. |
| `support_disputes` | One open dispute per contribution (partial unique index). |
| `support_state_history` | Immutable transition journal — *how* it got there, not just *where*. |

**Forbidden columns** (asserted absent by `npm run db:verify`):
`equity`, `ownership`, `share_*`, `valuation`, `dividend`, `roi`, `expected_return`,
`profit_share`, `success_probability`, `chance_of`, `credit_score`.

### Communication (4)

`notifications` · `notification_preferences` · `message_threads` · `message_thread_participants` ·
`messages`

`notifications.dedupe_key` has a partial unique index, so a duplicated event is suppressed rather
than double-delivered. Unread reads are served by a partial index on `(user_id, created_at)
WHERE read_at IS NULL`.

### Documents (2)

`documents` (metadata + server-generated storage key + SHA-256 checksum) ·
`document_extractions` (a **proposal**: nothing is written to a profile until the user accepts
individual fields, which is what prevents a mis-parsed CV from inventing a claim)

### Ops (3)

`audit_logs` (append-only, indexed by actor/target/action/time) · `jobs` (durable queue with
`FOR UPDATE SKIP LOCKED` claiming) · `rate_limit_buckets` (distributed rate limiting without Redis)

---

## Indexing strategy

| Pattern | Index |
| --- | --- |
| Hot feed | `(user_id, created_at DESC)` partial `WHERE read_at IS NULL` |
| Ownership checks | `(owner_id, updated_at)` |
| Foreign-key lookups | Every FK column is indexed |
| Skill filtering | GIN over `talent_index.skill_slugs` and `.domains` |
| Search | `users.handle`, `projects.slug` unique; `pg_trgm` added for fuzzy title/name matching |
| Uniqueness with history | Partial unique indexes (`ai_twins` one current per user, `support_disputes` one open per contribution) |
| Queue claiming | `jobs (status, run_after)` |

Every list query in the application has an index that matches its access path; equality columns
come first, range/sort columns after.

---

## Migrations

```bash
npm run db:generate   # generate SQL from src/server/db/schema
npm run db:migrate    # apply + seed reference data (idempotent)
npm run db:verify     # assert correctness, compliance and AI-safety invariants
```

`db:verify` fails the build on: missing tables, unexpected tables, forbidden columns, too few
enums/FKs/checks, missing critical indexes, or a broken partial-uniqueness invariant.

---

## Environment

| Variable | Purpose |
| --- | --- |
| `DB_DRIVER` | `pglite` (dev/test) or `pg` (production — enforced) |
| `DATABASE_URL` | Required when `DB_DRIVER=pg` |
| `DIRECT_URL` | Optional pooled URL; falls back to `DATABASE_URL` |
| `PGLITE_DATA_DIR` | Where the embedded database persists locally |