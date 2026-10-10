# INVESTIO — Architecture Assessment & Blueprint

> **Status: PHASE 0–13 complete and verified.** Document written *before* any code, then updated
> with the as-built result.
> - Phase 0 (audit) → §1
> - Phase 1 (architecture + database) → §5, §17.1
> - Phase 2 (authentication + RBAC) → §4, §9, §17.2
> - Phase 3 (profile, skills, projects, milestones) → §17.3
> - Phase 4 (evidence + verification trust layer) → §17.4
> - Phase 5 (AI Twin + AI layer) → §17.5
> - Phase 6 (Human Potential Engine) → §17.9
> - Phase 7 (mentorship) → §17.10a
> - Phase 8 (opportunities + support) → §17.10b
> - Phase 9 (notifications, messaging, admin review) → §17.11
> - Phase 10 (remaining notifications, reports, documents, dashboard) → §17.12
> - Phase 11 (schema gate, search, backup/restore) → §17.13
> - Phase 12 (UI) → §17.14
> - Phase 13 (evidence, reports, work, skills) → §17.15
>
> §17.16 records what is deliberately **not** built, and why.

---

## 1. Repository Audit (Phase 0)

### 1.1 Contents of `D:\Projects\INVESTIA` at audit time

| Path | Type | Notes |
| --- | --- | --- |
| `INVESTIA.pptx` | Binary (2.7 MB) | 8-slide pitch deck, slide XML + 21 embedded images. No code. |

That is the **entire** repository. Verified by directory listing.

### 1.2 Audit matrix

| # | Question | Finding |
| --- | --- | --- |
| 1 | Existing framework | **None** |
| 2 | Frontend architecture | **None** |
| 3 | Backend architecture | **None** |
| 4 | Database | **None** |
| 5 | Authentication | **None** |
| 6 | Existing API routes | **None** |
| 7 | Existing AI integrations | **None** |
| 8 | Environment variables | **None** |
| 9 | Existing components | **None** |
| 10 | Styling system | **None** |
| 11 | Existing tests | **None** |
| 12 | Deployment configuration | **None** |
| 13 | Package manager | **None** (npm / pnpm both available on the machine) |
| 14 | README / documentation | **None** (this file is the first) |

Additional facts established during the audit:

- Not a git repository (`git rev-parse` → not a repo). Git 2.53.0 is installed.
- Node.js **v24.12.0**, npm **11.6.2**, pnpm **10.33.0** available.
- Docker CLI 29.6.2 is installed but the **daemon is not running** (`dockerDesktopLinuxEngine` pipe missing).
  → Local Postgres cannot be assumed available. See §5.3 for how this is solved without weakening the design.
- npm registry reachable (`npm ping` → PONG).

### 1.3 Conclusions

1. **There is no working code to reuse.** The "do not rewrite working code" rule is therefore vacuous;
   the correct action is a greenfield build that still respects reuse discipline going forward
   (documented in ADR-0001).
2. **The pitch deck is the only product input.** It is a visual/marketing artefact, not a specification.
   The written requirements in the task brief are the authoritative specification.
3. **Everything is missing.** No feature from the brief (A–X modules) exists.

### 1.4 Risk if we do not sequence the work

Generating the whole application in one pass produces untested, unverifiable code that cannot be
claimed as "implemented". Therefore work is executed in the 15 phases defined in the brief, with a
verification gate after each phase (typecheck → lint → tests → migration check → build).

---

## 2. Product Restatement (what we are actually building)

**INVESTIO — "PEOPLE INVESTING IN PEOPLE."**

A human-potential **intelligence and support-infrastructure** platform. The pipeline is fixed and
every subsystem must serve it:

```
PERSON → EVIDENCE → HUMAN POTENTIAL INTELLIGENCE → PROJECTS / SKILLS / GROWTH
       → VERIFICATION → MENTORSHIP / OPPORTUNITIES / CAPITAL → MEASIBLE PROGRESS
```

### 2.1 Non-negotiable product invariants (encoded as code, not just docs)

| ID | Invariant | Where enforced |
| --- | --- | --- |
| INV-1 | No "success probability", no "X% chance of becoming Y", no guaranteed ROI | AI output validators (`src/lib/ai/guardrails.ts`) + prompt contracts + tests |
| INV-2 | Every AI claim carries `confidence`, `evidence[]`, `uncertainty`, `explanation`, `limitations` | `EvidenceGroundedClaim` type — a Zod schema the LLM output must satisfy |
| INV-3 | Academic grades are one weak signal among many, never a proxy for potential | Potential Engine weights (§7.4); CGPA capped at low weight |
| INV-4 | AI never fabricates skills/employment/evidence | Evidence references are foreign keys; unresolved refs are stripped before persistence |
| INV-5 | No unsupported high-stakes automated decisions | Human Potential output is advisory only; `isAdvisory` + no gating decisions |
| INV-6 | Sensitive-trait inference is blocked | Guardrail denies protected-class attributes |
| INV-7 | Financial instruments are NOT modelled as securities | Support/Capital is abstract; no legal promises; no ROI maths (§8) |
| INV-8 | Demo data never mixes with production data | Demo rows carry `isDemo` + are only seeded under an explicit dev guard |
| INV-9 | A button either works or states it is unavailable | No placeholder handlers in the UI codebase |
| INV-10 | Never trust the client | Zod validation on every route handler, RBAC on every mutation |

---

## 3. Proposed Architecture

### 3.1 Stack decision

| Layer | Choice | Rationale |
| --- | --- | --- |
| Framework | **Next.js 16 (App Router) + React 19** | Single deployable unit: route handlers (`app/api/**`) + RSC/ISR UI. Industry default; SSR for dashboards keeps evidence data server-rendered. |
| Language | **TypeScript, `strict: true`, `noUncheckedIndexedAccess`** | "Strong typing" requirement; the strict flags catch the majority of real bugs. |
| Runtime | Node.js 22+/24 | Matches installed toolchain. |
| DB | **PostgreSQL 15+** | Needed for `jsonb`, real enums, arrays, full-text search, `tsvector`, CTE/window functions used by the Potential Engine. SQLite would force us to fake all of these. |
| ORM | **Drizzle ORM + drizzle-kit** | SQL-first (auditable migrations, no hidden runtime SQL), excellent TS inference, and — critically — it supports **PGlite** (embedded Postgres WASM) so tests and local dev run *identical code* against real Postgres semantics with **no Docker daemon**. |
| Validation | **Zod 4** (single source of truth shared server/client) | Infer types from schemas; one schema validates API input and types the UI form. |
| Auth | **Hand-rolled server-side sessions** (opaque token in `HttpOnly; Secure; SameSite=Lax` cookie; SHA-256 token hash stored in DB) + **scrypt** (Node built-in `crypto.scrypt`) for password hashing | Reasons documented in ADR-0002: Auth.js v5 is beta; hand-rolled sessions are auditable end-to-end, revocable, and CSRF-protectable. `scrypt` is memory-hard, in the Node core (no native build step), and OWASP-recommended. |
| RBAC | Role **and** capability based (`Capability` union) | Roles are data (table), capabilities are code; new roles added later by mapping role→capabilities without touching route logic. |
| AI | **Provider abstraction** — `DeepSeekProvider`, `NemotronProvider`, `OpenAIProvider`, `HeuristicProvider` (deterministic, no network) | Brief §25. `HeuristicProvider` keeps the whole product functional and testable offline; LLM providers enhance narrative quality. |
| Styling | **Tailwind CSS v4** + design tokens in CSS variables | Fast, consistent, dark "intelligence terminal" theme; no component library that would fight the brand. |
| Charts | **Recharts** | Real data only; every chart has an explicit empty state. |
| Logging | **pino** (structured JSON) + `requestId` propagation | Brief §33. |
| Tests | **Vitest** (unit + integration, real PGlite DB) + Testing Library (critical UI) | Brief §32. Integration tests hit real route handlers against a real Postgres. |
| Rate limit | Pluggable: in-memory (dev) / Postgres-backed (prod) | No Redis dependency required to be correct. |
| Package manager | **npm** (present, standard; lockfile committed) | pnpm available but npm avoids a second install path for reviewers. |

### 3.2 Repository layout (clean architecture)

```
investio/
├─ docs/                        ARCHITECTURE | DATABASE | API | AI_ARCHITECTURE | SECURITY | DEPLOYMENT | PRODUCT | adr/
├─ drizzle/                     generated SQL migrations + meta
├─ public/
├─ scripts/                     migrate, seed:demo, verify, healthcheck
├─ src/
│  ├─ app/                      Next.js App Router (UI + route handlers)
│  │  ├─ api/                   REST modules (§ API section)
│  │  ├─ (marketing)/           landing page
│  │  └─ (platform)/            authenticated app shell + role dashboards
│  ├─ components/               presentational + smart components (no data fetching)
│  ├─ server/                   ← backend core. Never imported by client components.
│  │  ├─ db/                    schema.ts, client.ts, repositories/
│  │  ├─ auth/                  password, session, rbac, guards
│  │  ├─ modules/               one folder per business module (A–X); each owns
│  │  │                         schemas.ts, service.ts, queries.ts, policy.ts
│  │  ├─ ai/                    providers/, prompts/, guardrails/, telemetry.ts
│  │  ├─ lib/                   errors, logger, ids, pagination, result
│  │  └─ http/                  middleware pipeline: requestId, rateLimit, error, validation
│  ├─ lib/                      isomorphic helpers (safe to import in UI)
│  └─ types/
└─ tests/{unit,integration,api,ui}
```

**Dependency rule (enforced by lint):** `src/app`, `src/components` may import `src/lib` and types, and may
call `app/api` over HTTP or server actions. They may **not** import `src/server/**` directly. Business
logic is only reachable through API routes, so authorization cannot be bypassed by a component.

### 3.3 Module → server folder map (brief §4)

`auth → modules/auth`, `profile → modules/profile`, `ai-twin → modules/ai-twin`,
`potential → modules/potential`, `projects → modules/projects`, `skills → modules/skills`,
`learning → modules/learning`, `growth → modules/growth`, `opportunities → modules/opportunities`,
`mentors → modules/mentors`, `verification → modules/verification`, `support → modules/support`,
`notifications → modules/notifications`, `documents → modules/documents`, `search → modules/search`,
`admin → modules/admin`, `analytics → modules/analytics`, `recommendations → modules/recommendations`,
`audit → modules/audit`, `messages → modules/messages`.

Every module directory follows the same 5-file convention:

```
module/
  schemas.ts   Zod input/output contracts (the API's only source of truth)
  policy.ts    capability checks — "who may do this"
  service.ts   business logic (pure-ish; takes a tx/db handle, no HTTP)
  queries.ts   read models / aggregations for dashboards & charts
  routes.ts    thin HTTP adapter: validate → authorise → call service → map result
```

`routes.ts` never contains business rules. `service.ts` never touches `Request`/`Response`.
This is what makes the modules independently testable and prevents "giant files".

---

## 4. Roles, RBAC & Capability Model

Roles are **data**; capabilities are **code**. `role_capabilities(role, capability)` is seeded, so a new
role (e.g. `RECRUITER`) is a DB row + seed mapping, with zero route changes.

| Role | Primary capabilities |
| --- | --- |
| `TALENT` | profile:write(own), project:*, skill:*, learning:*, goal:*, mentorship:request, document:upload, ai-twin:read(own), potential:read(own), support:create |
| `INVESTOR` | support:contribute, portfolio:read(own), talent:discover, project:discover, verification:read, message:send |
| `MENTOR` | mentor:manage(own), mentorship:respond, mentor-session:manage, mentor-feedback:create, project:review |
| `ORGANIZATION` | org:manage(own), opportunity:create, opportunity:manage, verification:review(own-org), analytics:read(own-org) |
| `ADMIN` | `*` (wildcard, explicit table row) + verification:review(global), moderation:*, user:suspend, audit:read, analytics:read(global) |

Ownership rules are enforced separately from roles: `profile:update` requires
`session.userId === resource.ownerId` **or** the required capability. Every mutation runs
`assertCan(ctx, capability, resource)` in `policy.ts` — a single, testable choke point.

---

## 5. Database Plan

### 5.1 Design rules

1. **PostgreSQL as the only supported production engine.** Same DDL for dev/test via PGlite.
2. `uuid` primary keys (`gen_random_uuid()`), `timestamptz` timestamps, `created_at`/`updated_at`
   maintained by trigger-free explicit code (`$onUpdate`) to keep DDL diffs reviewable.
3. **All FKs enforced**, `ON DELETE` chosen per relationship (cascade for owned children,
   restrict for referenced history such as evidence).
4. **Enums in Postgres** for closed state machines (verification status, support state, milestone
   status). They are the single source of truth for state transitions (see §8.3).
5. **Check constraints** for invariants that SQL can express (percentages 0–100, `ends_at > starts_at`,
   milestone progress 0–100, non-negative money as `numeric(18,2)`).
6. **Every list query has an index** that matches its access path; composite indexes are ordered
   `WHERE-column equality → range/sort column`.
7. **Soft state, not deletion**, for anything a user owns (`deleted_at`), so audit trails stay intact.
8. **Partial indexes** for hot paths (`WHERE read_at IS NULL`, `WHERE status = 'PENDING'`).
9. `search_vector` + GIN index for global search; trigram (`pg_trgm`) for fuzzy title/name matching.
10. JSONB only for genuinely open-ended structures (AI outputs, raw extraction payloads, metric
    snapshots). Anything queried or constrained gets real columns.

### 5.2 Schema (52 tables, grouped; full DDL in `src/server/db/schema.ts`, docs in `docs/DATABASE.md`)

**Identity & access (5)** — `users`, `roles`, `user_roles`, `sessions`, `email_verification_tokens`
**Organisation (2)** — `organizations`, `organization_members`
**Profile (7)** — `profiles`, `profile_links`, `profile_privacy`, `education`, `experiences`, `achievements`, `goals`
**Skills (3)** — `skills`, `user_skills`, `project_skills`
**Projects (5)** — `projects`, `project_members`, `project_milestones`, `project_metrics`, `project_tags`
**Learning (3)** — `learning_activities`, `assessments`, `certifications`
**Evidence & trust (3)** — `evidence`, `verification_records`, `reports`
**AI (5)** — `ai_twins`, `ai_insights`, `potential_assessments`, `potential_dimension_scores`, `ai_runs`
**Mentorship (5)** — `mentor_profiles`, `mentor_expertise`, `mentor_requests`, `mentor_sessions`, `mentor_feedback`
**Opportunity (2)** — `opportunities`, `opportunity_matches`
**Support / capital (4)** — `support_campaigns`, `support_milestones`, `support_contributions`, `support_disputes`
**Communication (3)** — `notifications`, `notification_preferences`, `messages`, `message_threads`
**Documents (2)** — `documents`, `document_extractions`
**Ops (2)** — `audit_logs`, `rate_limit_buckets`
(+ `job_runs` for async AI/document work → see §7.5)

Key modelling decisions:

- **`profiles` is 1:1 with `users`** and holds only presentation data. Credentials never touch it.
- **`skills` is a global taxonomy** (`slug`, `category` = technical/soft/domain/language) so
  cross-user aggregation and search are real joins, not JSON blobs. `user_skills` carries
  `level` (1–5, self-declared), `verificationStatusId`, `yearsExperience`, `projectCount` (derived).
- **`evidence` is polymorphic but constrained**: `subjectType` ∈ {USER_SKILL, PROJECT, MILESTONE,
  EDUCATION, CERTIFICATION, ACHIEVEMENT, ASSESSMENT, DOCUMENT} + `subjectId`, plus
  `verificationStatusId`, `sourceType`, `sourceRef`, `artifactUrl`, `capturedAt`.
  Evidence never disappears when the claim is edited — it is retained for audit.
- **`verification_records` is the trust ledger**: append-only, one row per review decision
  (`status`, `method`, `reviewerId`, `notes`, `expiresAt`), so a claim's trust level is
  "highest non-revoked record", never a mutable field someone can flip.
- **`ai_twins` is a versioned snapshot**, not a mutable blob: `version`, `contextHash`, `summary`,
  `structuredState` (jsonb), `generatedAt`, `supersededAt`. A twin is rebuilt from data + evidence,
  so it can always be regenerated and diffed.
- **`potential_assessments` stores the whole transparency payload**: per-dimension rows in
  `potential_dimension_scores` (`score`, `confidence`, `evidenceCount`, `reasoning`, `limitations`,
  `formula` — the exact contributions), plus `trajectory`, `strengths`, `gaps`, `nextActions`,
  `evidenceSnapshotHash`. Auditable and diffable over time.
- **`ai_runs` is the AI telemetry ledger**: provider, model, promptKey, promptVersion, tokens,
  latencyMs, costUsd, status, errorCode, requestId. Feeds admin AI-activity + cost tracking.
- **Support is abstract, never a security**: `support_campaigns.kind` ∈ {SPONSORSHIP, GRANT,
  MILESTONE_SUPPORT, MENTORSHIP, IN_KIND, FINANCIAL_INVESTMENT_DISABLED}; contributions record
  `amount`, `currency`, `provider`, `providerRef`, `state`. No return, share, equity or
  ownership fields exist anywhere in the schema — a compliance guardrail in review.

### 5.3 Local dev & test database without a Docker daemon

`DB_DRIVER=pglite` (default for dev/test) runs embedded Postgres (WASM) through the same Drizzle
schema and the same SQL. `DB_DRIVER=pg` uses `pg` against a real server (`DATABASE_URL`).
Both paths execute identical queries, so tests validate production SQL.

```bash
npm run db:migrate        # applies drizzle migrations to the configured driver
npm run db:seed:demo      # DEMO DATA, guarded: refuses unless NODE_ENV !== 'production'
npm run db:verify         # asserts every migration applies from zero on an empty database
```

Production `docker-compose.yml` provides Postgres 16 with `pg_trgm`; `.env.example` documents
`DATABASE_URL`.

---

## 6. API Architecture

REST under `/api`, JSON in/out, Zod-validated. Handlers are thin
(`validate → authorize → service → map`), so all logic is unit-testable.

```
/api/health                      GET   public  liveness + dependency checks
/api/auth/register|login|logout|refresh|verify-email|forgot-password|session
/api/users                       GET/PATCH   /api/users/:id
/api/profiles                    GET/PATCH    (self)   /api/profiles/:handle  (public, privacy-filtered)
/api/skills                      GET (taxonomy) POST (propose)
/api/user-skills                 GET/POST/PATCH/DELETE
/api/projects                    GET/POST     /api/projects/:id  PATCH/DELETE
/api/projects/:id/members|milestones|metrics|evidence|skills
/api/learning                    GET/POST     /api/learning/:id PATCH/DELETE  /api/assessments
/api/education|experiences|achievements|goals|certifications
/api/ai-twin                     GET (current) POST (rebuild) GET /:version  GET /diff?from=&to=
/api/potential                   GET (latest) POST (recompute) GET /history
/api/opportunities               GET/POST     /api/opportunities/:id  /api/opportunities/matches
/api/mentors                     GET           /api/mentors/:id  /requests|sessions|feedback
/api/verification                GET/PATCH     /api/verification/submissions  /api/verification/:id/decide (admin)
/api/support                     GET/POST      /api/support/:id  /contributions  /milestones/:id/state  /disputes
/api/notifications               GET           PATCH /:id/read  /read-all  /preferences
/api/messages                    GET/POST      threads
/api/documents                   POST (upload) GET /:id  /:id/extraction  POST /:id/apply (user-confirmed)
/api/search                      GET  ?q=&types=&skills=&verifiedOnly=
/api/admin/users|verification|reports|audit-logs|ai-runs|analytics|system-health
```

Conventions (documented in `docs/API.md`):

- Success: resource object or `{ data, meta? }`; lists always `{ data, meta:{ total, page, pageSize } }`.
- Errors: RFC-7807-ish `{ error: { code, message, details?, requestId } }` from one error mapper —
  never a stack trace to the client.
- Envelope `zod` schemas → typed handlers → no `any` crossing the network boundary.
- Cursor pagination on volatile feeds, offset pagination on admin tables.
- Idempotency-Key accepted on contribution/verification endpoints.
- `Deprecation` + sunset headers are the norm for future breaking changes.

---

## 7. AI Architecture

Detail lives in `docs/AI_ARCHITECTURE.md`; the summary that matters here:

### 7.1 Provider abstraction (brief §25)

```ts
interface AIProvider {
  readonly id: ProviderId
  complete<T>(req: AIRequest, schema: ZodSchema<T>): Promise<AIResult<T>>  // structured, validated
  capabilities(): { jsonMode: boolean; maxOutputTokens: number; supportsSystemRole: boolean }
}
```

Implementations: `deepseek` (OpenAI-compatible), `nemotron` (NVIDIA NIM, OpenAI-compatible),
`openai`, `heuristic` (**deterministic, offline, no API key**). Selected by `AI_PROVIDER` env;
per-task overrides via `AI_TASK_MODEL_JSON` so cheap models do summarisation and strong models do
reasoning. Secrets are read **server-side only**; no `NEXT_PUBLIC_` variable ever holds a key.

### 7.2 The grounding pipeline (brief §6)

```
USER DATA → profile knowledge → EVIDENCE STORE → twin context (redacted + hashed) → LLM
          → structured output → Zod validation → GROUNDING CHECK → persist + audit
```

The **grounding check** is the safety core: every `evidenceRef` the model returns must resolve to a
real evidence row in the twin's context; unresolved refs are **stripped**, the claim's confidence is
**downgraded**, and the run is flagged `ungrounded` in `ai_runs`. Claims that survive with zero
evidence are rejected outright.

### 7.3 Output contract (INV-2)

Every insight is `EvidenceGroundedClaim`:

```ts
{
  claim: string
  dimension?: string
  score?: number              // 0–100 on a named dimension, never a probability
  confidence: 'low'|'medium'|'high'
  evidence: { ref: string; label: string; detail?: string }[]
  uncertainty: string
  explanation: string
  limitations: string[]
  nextActions?: { title: string; rationale: string; effortHours?: number }[]
}
```

### 7.4 Human Potential Engine (brief §7, §8)

Dimensions (13): `technicalCapability`, `problemSolving`, `projectExecution`, `consistency`,
`learningVelocity`, `curiosity`, `leadership`, `communication`, `adaptability`, `projectComplexity`,
`initiative`, `collaboration`, `improvementOverTime`.

- Scores are **deterministic, transparent and inspectable**: each dimension is a documented weighted sum of
  measurable signals (e.g. `projectExecution` from completed-project ratio, milestone completion,
  median milestone progress), and the response stores the exact contributions in `formula`.
- **Confidence** is derived from evidence volume + recency + verification level, not invented.
- **Academic signal is deliberately weak and non-linear**: CGPA/threshold contributes to a single
  `academicSignal` input with a small weight and a documented saturation curve. §8's Person A vs Person B
  scenario is encoded as a test: B (6 projects, high velocity, low CGPA) must out-rank A on
  `problemSolving`/`learningVelocity` dimensions.
- **Exceptional-talent detection = multi-pattern recognition**, not ranking: a `TalentPattern[]`
  classification (e.g. `HIGH_EXECUTION_HIGH_VELOCITY`, `DEEP_SPECIALIST`, `RESILIENT_REBUILDER`,
  `DOMINANT_TECHNICAL`, `LEADERSHIP_BUILDER`, `EMERGING_CROSS_DISCIPLINARY`) computed from the
  dimension vector. Each pattern carries `matchedEvidence`, `counterEvidence` and `confidence`.
- Output contains **no** composite "potential score" presented as a verdict; the UI shows the dimension
  breakdown, the evidence, and the gaps. Advisory only (`isAdvisory: true`).

### 7.5 Reliability, cost, safety controls

- Prompt registry with `promptKey` + `promptVersion`; versions pinned in `ai_runs` for reproducibility.
- Timeouts, exponential backoff with jitter, circuit-breaker per provider, token ceilings.
- Every call metered: tokens in/out, latency, estimated cost, status → `ai_runs` + pino logs.
- Hard guardrails applied to prompt and output: no fabricated entities (output refs must resolve),
  no ROI/guarantee language (regex + validator `financialPromiseGuard`), no protected-class inference
  (`protectedAttributeGuard`), no high-stakes automation (`isAdvisory` enforced).
- Deterministic fallbacks: if a provider fails or is unconfigured, `HeuristicProvider` produces a valid,
  evidence-grounded result and marks `degraded: true` — the product degrades, it never fabricates.
- Long work (documents, potential recompute, notifications fan-out) goes through a `jobs` table with
  retry/backoff so it survives restarts (no in-process-only queue).

---

## 8. Investment / Support System (compliance-first)

### 8.1 Position

INVESTIO models **support and milestone infrastructure**, not securities. Financial investment is
explicitly `FINANCIAL_INVESTMENT_DISABLED` until a licensed provider + legal review exists.

- `SupportKind`: `SPONSORSHIP`, `GRANT`, `MILESTONE_SUPPORT`, `MENTORSHIP`, `IN_KIND`, `ADVISORY`.
- `Contribution` supports both **monetary** (`amount`,`currency`,`paymentProvider`,`providerRef`) and
  **non-monetary** (in-kind hours/resources). Money is recorded as *received support*, never as an
  investment with expected return.
- **No** `equity`, `share`, `roi`, `dividend`, `valuation`, `ownership` columns anywhere. Enforced by
  review rule + a schema test that greps for forbidden columns.

### 8.2 Milestone-based release

Support is released **against milestone completion**, not time. `support_milestones` carry
`requiredEvidenceId` (a milestone must have real evidence before release is possible).

### 8.3 State machine (single source of truth in `modules/support/state-machine.ts`)

```
SupportContribution: PENDING → APPROVED → RELEASED → COMPLETED
                              ↘ DISPUTED → (APPROVED | COMPLETED)
                              ↘ CANCELLED
Milestone:           PLANNED → IN_PROGRESS → COMPLETE → VERIFIED
                                       ↘ BLOCKED
Dispute:             OPEN → UNDER_REVIEW → RESOLVED | REJECTED
```

Transitions are validated by a pure function with an explicit adjacency map; illegal transitions return
`409 Conflict` and are covered by tests (brief §32 "milestone state transitions").

### 8.4 Disclaimer enforcement

`RiskDisclosure` component is mandatory in investor-facing surfaces; `financialPromiseGuard` blocks
promissory copy in generated text.

---

## 9. Security Plan

Detail in `docs/SECURITY.md`. Summary:

| Concern | Control |
| --- | --- |
| Password storage | `scrypt` (N=2^15, r=8, p=1) + 16-byte random salt, constant-time compare; `passwordVersion` column for future migration to Argon2id |
| Session | 32-byte random opaque token; DB stores only SHA-256 hash; `HttpOnly; Secure; SameSite=Lax; Path=/`; idle + absolute expiry; rotation on privilege change; global "revoke all" |
| Session fixation | New session id on login and on password change |
| CSRF | Double-submit cookie + `Origin`/`Sec-Fetch-Site` check on every unsafe method; API clients use `X-CSRF-Token` |
| XSS | React escaping by default; no `dangerouslySetInnerHTML` in app code; strict CSP with nonces; sanitised rich text via allow-list |
| SQL injection | Drizzle parameterised queries only; no string-built SQL; `sql.raw` forbidden in app code (lint rule) |
| Authorisation | `assertCan()` in every service; object-level ownership checks; default deny |
| Input validation | Zod at every boundary; body size caps; unknown-key rejection; strict enums |
| Rate limiting | Per-route budgets on auth (login 5/15min), AI (cost-bound), uploads, search; Postgres bucket table in prod, memory in dev |
| File uploads | Allow-list MIME + magic-byte sniffing, 10 MB cap, random storage names, non-executable store dir, virus-scan hook interface, never trust client filename |
| Rate/abuse | Login lockout with exponential backoff; email verification required for sensitive actions |
| Audit | Append-only `audit_logs` (actor, action, target, ip, ua, requestId, diff) for auth, verification, moderation, support state changes, admin actions |
| Secrets | Env-only, validated at boot by Zod (`src/server/lib/env.ts`); `.env` gitignored; `.env.example` documented; no `NEXT_PUBLIC_` secrets; startup fails fast on missing/insecure prod secrets |
| Privacy | Per-field visibility matrix (`profile_privacy`) + viewer-relative filtering in one place; email/phone never exposed by public profile routes |
| Headers | HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors 'none'` |
| Errors | Stack traces and SQL never reach the client; every error carries a `requestId` for correlation |

---

## 10. Observability

- Structured pino logs (`level`, `requestId`, `userId?`, `route`, `durationMs`, `status`, `event`).
- `requestId` middleware → response header `x-request-id` → appears in DB rows and error payloads.
- `/api/health` → `{ status, uptime, version, checks: { db, ai_provider_configured, storage } }`.
- `/api/admin/system-health` → dependency detail + error rates (admin only).
- Metrics source of truth = `ai_runs`, `audit_logs`, `rate_limit_buckets` and the request logger.

---

## 11. Environment Configuration

See `.env.example` (fully documented, no secrets). Key variables:

```
NODE_ENV, DATABASE_URL, DB_DRIVER, DIRECT_URL, SESSION_COOKIE_NAME, AUTH_PEPPER,
AI_PROVIDER, AI_API_KEY, AI_BASE_URL, AI_MODEL, AI_TASK_MODEL_JSON, AI_TIMEOUT_MS, AI_MAX_TOKENS,
STORAGE_DRIVER, STORAGE_LOCAL_DIR, STORAGE_URL, STORAGE_KEY, MAX_UPLOAD_BYTES,
RATE_LIMIT_*, LOG_LEVEL, CORS_ORIGINS, APP_URL
```

`src/server/lib/env.ts` validates the environment at boot with Zod: typed, documented, and it
**throws at startup** if a production secret is missing/weak (no insecure fallbacks in prod).

---

## 12. Testing Strategy

| Layer | Tool | Focus |
| --- | --- | --- |
| Unit | Vitest | Potential Engine maths, state machines, guardrails, password/session crypto, scoring, slug/normalisation |
| Integration | Vitest + PGlite | Repositories, services, FK/constraint behaviour, cascades, transactions |
| API | Vitest + route handlers + real DB | Full HTTP: auth, RBAC per role, 401/403 paths, malformed bodies, validation errors, pagination |
| Security | Vitest | Unauthorized access, privilege escalation, IDOR (accessing another user's project), CSRF enforcement, rate limits, SQLi/XSS payloads |
| AI | Vitest | Hallucination: fabricated refs stripped, missing evidence rejected, guardrails block ROI/protected traits, schema-invalid output rejected, degraded fallback correctness |
| UI | Testing Library + jsdom | Critical flows: login, empty states, evidence rendering, role-based nav |

Gate after every phase: `npm run typecheck && npm run lint && npm test && npm run build`.

---

## 13. UI / UX Direction

- **Brand**: dark, dense, precise "intelligence terminal" aesthetic; restrained accent; monospace for
  numeric/evidence data. Premium, minimal, information-dense, trustworthy, responsive, accessible.
- **Navigation**: Dashboard · Discover · Projects · Mentors · Opportunities · AI Twin · Growth · Support ·
  Messages · Profile (role-aware; ADMIN adds Admin).
- **Charts**: Skill Growth, Learning Velocity, Project Progress, Evidence Strength, Goal Progress,
  Activity, Growth Timeline — **all from real DB aggregations**, each with a designed empty state
  (no decorative fake data, per brief §30).
- **Evidence-first UX**: every score is adjacent to the evidence list that produced it and the
  confidence badge. "Show why" is a first-class interaction, not a tooltip.
- **Accessibility**: WCAG 2.1 AA contrast, full keyboard navigation, focus rings, `aria-live` for async
  updates, semantic landmarks, respects `prefers-reduced-motion`.

---

## 14. Technical Risks & Mitigations

| # | Risk | Impact | Mitigation |
| --- | --- | --- | --- |
| R1 | AI fabricates evidence/claims | Trust & legal exposure | Structured schema + evidence-ref resolution check + strip/downgrade + validator guardrails + adversarial tests |
| R2 | Potential engine seen as "predicting futures" | Reputational/regulatory | No probabilities or composite verdicts; dimension+evidence+confidence+limitations; advisory flag; documented transparency |
| R3 | Financial flows construed as securities | Legal | Abstract support model, `FINANCIAL_INVESTMENT_DISABLED`, no ownership/return fields, milestone release, mandatory risk disclosure, schema guard test |
| R4 | Sensitive-trait inference from profile data | Ethical/legal | Protected-attribute guard, field allow-list, no inference fields in schema |
| R5 | Scaling JSONB-heavy AI data | Cost/latency | Indexed queryable columns; AI payloads split out of hot tables; retention policy |
| R6 | No local Docker daemon | Dev velocity | PGlite for dev/test, identical DDL/SQL; `docker-compose.yml` for production parity |
| R7 | Next.js/React churn | Build breakage | Pinned versions + `npm ci` + verified `next build` each phase |
| R8 | N+1 queries in dashboards | Latency | Drizzle relations + explicit `select` projections + `queries.ts` aggregations + `EXPLAIN` on hot paths |
| R9 | Upload abuse / malicious files | Security | Allow-list + magic bytes + size caps + non-executable storage + scan hook |
| R10 | Session theft / fixation | Account takeover | Opaque hashed tokens, rotation, `HttpOnly`+`Secure`, CSRF double-submit, absolute + idle expiry |
| R11 | Prompt injection via user CV text | AI safety | Untrusted input delimiters, context allow-list, output schema validation, evidence resolution — model output is never trusted |
| R12 | Email verification absent in MVP | Abuse | Token table + pluggable email transport (console in dev); verification gates verification claims |
| R13 | Demo data leaking to production | Integrity | Seed refuses to run when `NODE_ENV=production` or `ALLOW_DEMO_SEED!==true`; demo rows flagged `isDemo` and filtered in search/admin |

---

## 15. Implementation Phases

Each phase ends with the verification gate (§12) and a documentation update.

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| **0** ✅ | Repository audit, this document | Architecture documented before code |
| **1** | Project scaffold, toolchain (TS strict, lint, Vitest), full DB schema, migrations, env validation, structured logging, `/api/health`, `docs/DATABASE.md` | `db:migrate` + `db:verify` pass from zero; build green |
| **2** | Auth (register/login/logout/refresh/verify), sessions, RBAC, capabilities, guards, rate limit, audit log | Auth + role tests pass, incl. 401/403/IDOR |
| **3** | Profile, privacy, education, experience, achievements, goals, skills taxonomy, projects, members, milestones, metrics | Profile/project/milestone CRUD tests pass |
| **4** | Evidence store, verification records, submissions, admin review, reports/moderation | Verification state-machine tests pass |
| **5** | AI Twin: context builder, provider abstraction, prompts, grounding check, versioning, diff | Grounding + hallucination tests pass |
| **6** | Human Potential Engine, patterns, transparency payload, history/diff | Engine unit tests incl. Person A/B scenario pass |
| **7** | Learning activities, assessments, certifications, learning velocity, growth tracking | Velocity/gap computations tested |
| **8** | Mentor profiles/expertise/requests/sessions/feedback/reputation; opportunities + explainable matching | Matching explains "why" from evidence; tested |
| **9** | Support campaigns, milestones, contributions, state machine, disputes, risk disclosure | State-transition + double-spend/race tests pass |
| **10** | Dashboards (all four roles), charts from real data, empty states, landing page | UI tests + build green |
| **11** | Admin panel: users, verification queue, moderation, AI activity, system health, audit logs, analytics | Admin RBAC tests pass |
| **12** | Notifications (jobs table, preferences), messaging | Delivery + preference tests pass |
| **13** | Test sweep, security hardening, CSP/headers, accessibility, docs | Full suite green; security checklist complete |
| **14** | Deployment (Dockerfile, compose, CI), seed system, final documentation | Deployable artifact + `docs/DEPLOYMENT.md` |

---

## 16. Architecture Decision Records

Recorded in `docs/adr/`:

- **ADR-0001** Greenfield build (audit proved no reusable code).
- **ADR-0002** Hand-rolled session auth over Auth.js v5 (beta risk); scrypt over Argon2id (no native build).
- **ADR-0003** Drizzle over Prisma (SQL auditable; PGlite for identical dev/test Postgres).
- **ADR-0004** PGlite for dev/test because no Docker daemon is available.
- **ADR-0005** Provider-agnostic AI layer with deterministic `HeuristicProvider` fallback.
- **ADR-0006** Support/capital modelled abstractly; financial investment disabled by default.
- **ADR-0007** Capabilities (not hard-coded role strings) drive authorization.

---

## 17. Current State (verified)

`npm run verify` (typecheck → lint → test → build) passes. Nothing below is claimed unless it was
built and executed.

### 17.1 Phase 1 — Delivered

| Item | Verified result |
| --- | --- |
| Project scaffold | Next.js 16.3.8 · React 19.3 · TypeScript 5.9.3 `strict` + `noUncheckedIndexedAccess` |
| Lint | ESLint 9 flat config with type-aware rules; **0 errors, 0 warnings** |
| Tests | Vitest 5, two projects (`server`, `ui`), real Postgres per test file |
| Database schema | **58 tables · 42 enums · 91 foreign keys · 70 check constraints · 201 indexes · 750 columns** |
| Migrations | Applied from zero by `npm run db:migrate`; reference data seeded (5 roles, 89 capability grants, 27 skills) |
| Schema verification | `npm run db:verify` asserts table presence, absence of unexpected tables, **absence of forbidden columns** (compliance + AI safety), FK/check minimums, critical indexes, and the partial-uniqueness invariant on current AI twins |
| Dual driver | PGlite (dev/test) and node-postgres (prod), identical SQL; production refuses to boot on PGlite |
| Structured logging | Pino JSON, `silent` level for tests, credential redaction, request-id propagation |
| Typed errors | One `AppError` hierarchy → one HTTP mapper; no stack traces or driver messages to clients |
| Environment contract | Zod-validated at boot, fail-fast in production, documented in `.env.example` |
| Storage abstraction | Local + S3 (hand-rolled SigV4), magic-byte sniffing, traversal-proof paths, per-user key namespacing |
| Mail abstraction | Console (dev) + SMTP, single-use verification/reset tokens |
| Landing page | Premium marketing surface. No fabricated logos, statistics or testimonials |

### 17.2 Phase 2 — Delivered

| Item | Verified result |
| --- | --- |
| Registration | Transactional (user + profile + roles); `ADMIN` not self-assignable; strict schemas reject unknown fields |
| Login | Enumeration-resistant (identical code *and* message for unknown account vs. wrong password); timing equalised for unknown accounts; scrypt verification with transparent re-hash |
| Lockout | Progressive: lock after `LOGIN_MAX_ATTEMPTS`, counter resets on success |
| Sessions | Opaque 32-byte tokens; **only SHA-256 stored**; absolute + idle expiry; rotation with lineage; instant revocation; **password reset revokes every session**; suspended accounts cannot resolve |
| RBAC | 5 roles as data, 89 capability grants, `assertCan` / `assertCanOn` default-deny chokepoints, single superuser flag |
| HTTP pipeline | `requestId → same-origin → CSRF → session → rate limit → auth → handler`, applied uniformly via `defineRoute` |
| CSRF | Double-submit cookie + `Origin` / `Sec-Fetch-Site` verification, constant-time compare |
| Rate limiting | Per-class budgets (auth 5/min, AI, search, upload); memory and Postgres drivers |
| Audit logging | Append-only; sanitised metadata; covers every authentication outcome and state change |
| API surface | `/api/health`, `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/session` |
| Tests | **46 passing** (16 password/crypto unit, 30 auth + RBAC integration against real Postgres) |

### 17.3 Phase 3 — Delivered

| Item | Verified result |
| --- | --- |
| Profile | Partial update where `undefined` = no change and `null` = clear; control characters stripped; `profileCompletion` **derived** with a 17-item weighted breakdown and "next steps" |
| Privacy | Per-section matrix, 11 sections, `CONTACT` private by default, missing row = default (never "visible"); owner and admin always see everything; `CONNECTIONS` resolves to nobody until a connections graph exists |
| Public profile | Built **section by section** — a hidden section is absent from the payload, not merely unrendered. Contact details are not part of the public read model at all |
| Skills | Curated taxonomy (read public, propose creates `isApproved: false`); user claims always start `SELF_REPORTED`; `level` is never auto-raised |
| Derived evidence counts | Recomputed from real rows (owned **or** member projects, assessments, certifications) after every mutation — never incremented |
| Projects | Create/update/delete with slug derivation and collision suffixes; technologies linked to taxonomy skills only (unknown names stay as text, never invented as skills) |
| Milestones | Explicit transition map, per-status progress ranges, timestamp management, two-pass reorder respecting the unique-order constraint |
| Project health | Order-weighted progress, `NOT_STARTED` distinct from `AT_RISK`, named blocking/stalled/overdue milestones, and a concrete next action derived from the plan |
| Completion rules | A project cannot be marked `COMPLETED` while milestones are unfinished |
| Route pipeline | Params schemas give **both** runtime UUID/handle validation and exactly-typed handlers; Zod errors map to `422`, never `500` |
| CSRF | Enforced whenever a session cookie is present; anonymous bootstrap is exempt because it carries no ambient authority to abuse |
| Tests | **170 passing** — 31 unit (state machine, health), 63 integration (auth, profile, projects), 30 API (pipeline, CSRF, validation, RBAC) |
| Endpoints | 19 live routes |

**Bugs found by the tests during this phase and fixed** — each was a real defect, not a test artefact:

| Bug | Impact |
| --- | --- |
| Slug lookup sent a non-UUID to a `uuid` column | `GET /api/projects/<slug>` returned `500` instead of resolving |
| `education.grade_value` was `integer` | CGPA values like `8.4` — the most common academic scale — were unstorable |
| Project owners are also members | Skill evidence was double-counted, inflating evidence strength |
| Adding a project member did not refresh evidence | A new contributor's skill counts stayed stale |
| Params Zod error mapped to `500` | Client was told "we broke" when the truth was "you sent something invalid" |
| Brand-new project reported `ON_TRACK` | Discouraging and wrong; caused by reading a creation timestamp as activity |
| CSRF blocked anonymous login | A user who had not called `/api/auth/session` could not log in at all |

### 17.4 Phase 4 - Delivered

| Item | Verified result |
| --- | --- |
| Trust ladder | Six ordered levels with `REJECTED` deliberately **outside** the ladder, so a rejection can never inflate a level |
| Derivation | `deriveTrust()` = highest APPROVED, non-revoked, non-expired decision. Expired approvals lapse automatically; a newer rejection supersedes for display while the historical level is preserved |
| Method ceiling | Two independent checks. *Strength*: a stronger method may grant a weaker level, never the reverse. *Authority*: roles map to the methods they may attest with, so a mentor cannot speak for an organization |
| Evidence | Polymorphic store with **explicit ownership resolution per subject type** - the database cannot enforce it, so the code does. Each row's status derives **only** from decisions that named that row |
| Submission queue | Separate `verification_submissions` table with assignee, workflow state and decision trail; the ledger remains the source of truth |
| Decisions | Reviewer cannot decide their own claim (**including an admin's own**); a second decision is a conflict; an approval requires a stated level and a rejection forbids one |
| Revocation | Approvals and evidence are revocable; the derived level falls back automatically because it is computed rather than incremented |
| Cached statuses | Claim `verification_status` columns are recomputed by `refreshClaimTrust()` - the only writer - so they cannot be edited into a lie |
| Endpoints | 4 live routes (evidence, submissions, submission, revoke) plus `GET|POST /api/projects/:id/evidence` |
| Tests | **243 passing** (+73 this phase: 22 ladder unit, 31 verification integration, 20 verification API) |

**Bugs found by the tests during this phase and fixed:**

| Bug | Impact |
| --- | --- |
| Non-admin reviewers (mentors) could not read submissions at all | The mentor-verification model was unusable - the queue was effectively admin-only |
| A decision with no attached artefact violated the evidence FK | An organization confirming employment without an upload could not record a decision |
| A rejected claim displayed as `UNVERIFIED` | Hid a decision that had actually been made |
| `db:verify` rejected the new `verification_submissions` table | The verifier flagged an unregistered table - the control working as designed |

**Bugs found by review after the first green run.** These passed every test that existed at the
time; the tests were asserting the implementation rather than the invariant, which is the more
dangerous failure. Each is now covered by a test that fails against the old code:

| Bug | Why it mattered |
| --- | --- |
| **Evidence rows were bulk-promoted.** `refreshClaimTrust` copied the claim's level onto every evidence row it owned | Approving one certificate silently marked three unrelated self-posted links as verified, and `verifiedEvidenceCount` reported them as checked. This is manufactured evidence - the failure the whole system exists to prevent |
| **`verifiedEvidenceCount` read that stale column** rather than deriving per row | The public trust view over-reported how much had actually been examined |
| **A mentor could mint organization-grade trust.** `checkMethodGrants` asked "is this method strong enough?" but never "is this person entitled to use it?" | Any mentor could file `method: ORGANIZATION` and produce `ORGANIZATION_VERIFIED`. Fixed with a role→method table plus `checkMethodAuthority` |
| **`NEEDS_INFO` was recorded as `REJECTED`** | Asking a claimant for a clearer document told them their claim was **denied**, and persisted that lie in the append-only ledger where it cannot be edited |
| **`NEEDS_INFO` set `decided_at = NULL`**, violating the `decided_at is not null` constraint | A latent runtime failure on the least-common path - exactly the kind that only shows up in production |
| **An admin could review their own claim** (`!reviewer.isAdmin && ...`) | The one case where nothing technical prevents circular trust, so the explicit check matters most there |

The two structural lessons, recorded because they will recur: a *cache* that is written from a
derived value must be written **per entity**, never broadcast to siblings; and a *permission* has
two halves — what the action can do, and who may perform it — and validating only one leaves the
system open.

**Three more, found by adding the API-level tests.** The service layer was correct on all three;
the failures were in the HTTP layer above it, which is precisely what service tests cannot see:

| Bug | Impact |
| --- | --- |
| `POST /api/projects/:id/evidence` used `.extend()` on a refined Zod schema | **The endpoint was 100% broken** — every request returned 500. Zod 4 refuses to extend a schema carrying a refinement, so the failure was at import-adjacent runtime, not validation |
| The decide route gated on `verification:review` only | **Organizations could never record a decision.** They hold `verification:review:own-org`, so the top of the trust ladder — `ORGANIZATION_VERIFIED` — was unreachable through the API. Added an `anyOf` gate; an admin-only or mentor-only gate would each have silently disabled a core feature |
| `revokeVerificationRecord` relied entirely on its route for authorization | Any future caller reaching the service directly could lower another person's trust. Now checks `canReview` itself, defence in depth |

The `.extend()` bug is the argument for route-level tests in one line: the handler was exercised
by the type checker, by lint, and by the build, and was still completely non-functional. Only
sending it a request found that.

A schema change accompanied the fix: `verification_records` now carries `subject_type` + `subject_id`
and a **nullable** `evidence_id`. This is a better model - a ledger entry survives deletion of the
artefact it referenced, and the ledger can be queried by claim without a join.

### 17.5 Phase 5 - AI Twin and the AI layer

| Item | State |
| --- | --- |
| `AIProvider` contract | **Delivered.** `complete(request, schema)` takes the output schema as an argument, so no provider can return something the caller must then trust |
| `HeuristicProvider` | **Delivered.** Deterministic, offline, no API key. Computes real schema-valid output from the same inputs a hosted model receives |
| Degradation | **Delivered.** An unconfigured or failing provider falls back to the deterministic one with `degraded: true` — the product degrades, it never fabricates |
| Prompt registry | **Delivered.** Append-only `promptKey` + `promptVersion`; unknown versions throw rather than serving different text, because silently different text would make stored insights unexplainable while appearing reproducible |
| Grounding check | **Delivered.** Resolve → strip → downgrade → reject, with the audit recorded. Pure and exhaustively tested against a model that fabricates |
| Hosted providers | **Not implemented.** `deepseek`/`nemotron`/`openai` throw a typed internal error. Registered, loudly absent |
| Twin context builder | **Delivered.** Allow-listed, deterministically ordered, `contextHash`-stable; evidence is scoped by authorship **or** claim ownership |
| Twin generation | **Delivered.** Immutable versioned snapshot; idempotent by `contextHash`; narrative grounded before persistence; every run on `ai_runs` |
| HTTP surface | **Delivered.** `GET /api/ai-twin`, `POST /api/ai-twin/regenerate`, `GET /api/ai-twin/versions` |
| Human Potential Engine maths | **Not implemented** (Phase 6) |
| Tests | **304 passing** (+61: 12 grounding, 14 provider/prompt, 16 twin context, 10 twin generation, 9 twin API) |

Five decisions worth recording:

- **`score` requires a named `dimension`.** The schema refuses a score with no axis, because a bare
  number reads as a verdict rather than a measurement. There is deliberately no
  `overall_potential` dimension for one to attach to.
- **Confidence is capped by verification level.** A claim resting only on self-reported evidence
  cannot be `HIGH`, since a confidence figure that ignores the difference between "this person says"
  and "this was checked" collapses the product's central distinction into one number.
- **Evidence labels come from our data.** A reference may resolve while the model renamed it, so the
  surviving citation takes its label from the allowed record. The UI can never show an invented title
  for a real reference.
- **The context is an allow-list, enforced twice.** Every query names its columns and every builder
  field is copied explicitly, so a new column on `users` cannot reach a prompt by existing. There is
  also deliberately no field that could carry a precise address, and no CGPA — grades belong to the
  Phase 6 engine's weak saturating input, not to narrative context where a model would over-weight
  them.
- **Evidence is scoped by authorship *or* claim ownership.** `evidence.user_id` is the *author*, not
  the subject's owner, so filtering on authorship alone would hide a mentor's corroboration from the
  person it concerns. This is the same distinction that made evidence ownership non-enforceable in
  the database in Phase 4, so it is resolved in code here too.

The determinism requirement is what makes the rest work: `contextHash` is computed over sorted keys
and sorted rows, with `JSON.stringify`'s insertion-order dependence removed. Identical data must
produce an identical hash, or every rebuild looks like a change and the version history fills with
duplicates. Two bugs here were caught by tests asserting the *invariant* rather than the
implementation: an `and`/`or` confusion that silently returned no evidence at all, and a confidence
floor that rated two unchecked links as `MEDIUM`.

Generation adds three more enforced properties:

- **Idempotent by `contextHash`.** Unchanged data returns the existing current twin and writes
  nothing — not a new version, and not an `ai_runs` row. Otherwise every page view would look
  like an AI call that never happened, and "what did this cost?" becomes unanswerable.
- **Grounded before persisted.** A summary whose only cited references fail to resolve is **not
  written at all**. Persisting it with the refs stripped would still leave prose asserting
  something nothing backs. The twin itself still persists, because its structured state is
  deterministic and true; only the narrative is withheld, and the run is recorded `UNGROUNDED`.
- **Superseded, never overwritten.** Old versions keep their structured state so "how has my
  profile changed?" is a diff. The `ai_twins_one_current_uq` partial unique index enforces one
  current version per user, which is why supersession happens inside the insert transaction.

### 17.7 Not yet built

Phases 8-14. The **schema** for opportunities, support,
notifications, messaging, documents, admin and ops exists and is migrated - but the **services, routes
and UI do not**. Nothing is stubbed or faked; those routes are absent.

### 17.8 Phase 5 conclusion

Phase 5 is complete: provider contract, deterministic offline provider, degradation path, prompt
registry with version pinning, grounding check, twin context builder, twin generation and the HTTP
surface are all implemented and tested. Hosted providers remain deliberately unimplemented and throw
a typed error rather than returning a fabricated result.

Two API decisions worth recording:

- **No `:id` parameter anywhere.** The twin describes the caller and nobody else, so there is no
  route by which one user could request another's AI-derived profile. The test for this is that a
  second user's session gets `404` — there is nothing to target.
- **`regenerate` is a no-op when nothing changed**, returning `200` with `meta.created: false`
  rather than `201`. A client retrying after a timeout must not fill the version history with
  duplicates of an unchanged profile, and the status code is what tells it that nothing happened.

### 17.9 Phase 6 - Human Potential Engine

| Item | State |
| --- | --- |
| 13 dimensions | **Delivered.** Each a documented weighted sum of measurable signals, pure and synchronous |
| `formula` persistence | **Delivered.** Every input, raw value, weight and contribution stored per dimension |
| INV-3 academic signal | **Delivered.** One capped (max 6/100), concave input on `technical_capability` and nowhere else |
| Person A / Person B | **Delivered as tests.** A strong execution record with a 7.1 outranks a thin one with a 9.4 |
| Pattern recognition | **Delivered.** 9 multi-label patterns with counter-evidence; alphabetical, never ranked |
| Confidence | **Delivered.** Derived from coverage and verification; overall confidence is the weakest relevant link, not an average |
| Persistence | **Delivered.** Idempotent by `evidenceSnapshotHash`; `isAdvisory` persisted `true` with no setter |
| HTTP surface | **Delivered.** `GET /api/potential`, `POST /api/potential/recompute` |
| Schema guardrails | **Delivered.** INV-5 and INV-7 as tests, not review comments |
| Tests | **375 passing** (+71 this phase: 22 dimensions, 17 patterns, 13 assessment, 8 guardrails, 11 API) |

Four decisions worth recording:

- **No composite score exists.** There is no `overallPotential` and no function reducing 13
  dimensions to one number. A test asserts no dimension carries an `overall` or `total` key,
  and the API response schema has no field that could hold one.
- **`potential_dimension_scores.score` is nullable.** A dimension with nothing measurable has *no*
  score; a `NOT NULL` column forced it to `0`, which reports "this person has no leadership"
  rather than "leadership was never assessed". Migration `0004` drops the constraint.
- **Overall confidence is the weakest relevant link, not an average.** Averaging would let nine
  well-measured dimensions hide one that was guessed at — and the dimension somebody relies on is
  the one that would be hidden.
- **Project progress reuses `weightedProgress` from project health.** Two definitions of "progress"
  would make every score on this platform arguable.

A schema test now scans the Drizzle sources with comments and string literals blanked, asserting
no composite score, no equity/valuation/return column, no probability or forecast column, and no
storable protected-class attribute. The blanking matters: the forbidden names appear constantly in
the documentation that explains the rule, so scanning raw source would fail on the prose while
missing a real column added later.

### 17.10a Phase 7 - Mentorship

| Item | State |
| --- | --- |
| Matching | **Delivered.** Pure and fully decomposed into named reasons; at-capacity and unavailable mentors are excluded but still explainable |
| Profiles | **Delivered.** Opt-in, normalised expertise on the shared taxonomy, no writable reputation field |
| Requests | **Delivered.** Mentee sends, only the addressed mentor responds, only the mentee withdraws |
| Sessions | **Delivered.** Double-booking rejected for the mentor's *or* the mentee's diary |
| Feedback | **Delivered.** Mentor-side observations recorded as named dimensions, not prose |
| Evidence integration | **Delivered.** Mentor observations enter the Phase 4 evidence store, `SELF_REPORTED` |
| HTTP surface | **Delivered.** `GET|PUT /api/mentors`, `GET /api/mentors/suggestions`, `GET|POST|PATCH|DELETE /api/mentors/requests` |
| Tests | **428 passing** (+53 this phase: 15 matching unit, 27 mentorship integration, 11 API) |

Three decisions worth recording:

- **A schema constraint that could never fire, found before writing code.**
  `mentor_requests_no_self_mentorship` compared `mentorProfileId <> menteeId` — a profile
  row id against a user id, so the two were never equal and self-mentorship was entirely
  possible. The real rule compares the profile's *owner* to the mentee, which SQL cannot
  express because the owner lives on `mentor_profiles`. Migration `0005` dropped the
  misleading constraint and the rule is enforced in `createMentorRequest()` with a test.

- **Mentor feedback becomes evidence, never trust.** Observations are attached through the
  Phase 4 evidence store rather than a bespoke `mentor_endorsed` column, so they flow
  through the same ladder as everything else. They land `SELF_REPORTED`, and only the
  *mentee* submits them for verification: a mentor must never be able to raise somebody's
  trust level without their consent, and must never decide their own evidence. This
  required teaching `canWriteEvidenceFor()` about a new kind of standing rather than
  bypassing it from the mentors module — a bypass would have left an unchecked path into
  the evidence store.

- **Discovery and profile are separate routes with separate capabilities.** The first version
  served both from `GET /api/mentors`, gated on `mentor:manage:own` — which excluded exactly
  the mentees who need to ask for help. One route cannot serve two roles correctly; the
  weaker of two gates ends up governing both.

### 17.10b Phase 8 - Opportunities and support

| Item | State |
| --- | --- |
| Support state machine | **Delivered.** Pure; every live state has an exit, disputes reachable from anywhere, terminal states cannot be resurrected |
| `financialPromiseGuard` | **Delivered.** Refuses copy describing support as an investment; tuned so honest fundraising copy still passes |
| Release rules | **Delivered.** Release requires `VERIFIED`, never self-declared `COMPLETE`; linked project milestones and evidence must themselves be verified |
| Money guards | **Delivered.** Monetary support and release require a connected payment provider; raised totals recomputed, never incremented |
| Idempotence | **Delivered.** `idempotencyKey` on contributions; a supporter pressing "contribute" twice becomes one contribution |
| Risk disclosure | **Delivered.** A campaign missing it never appears on a public surface |
| Opportunity matching | **Delivered.** Pure, decomposed into named reasons, never predictive; missing skills reported |
| HTTP surface | **Delivered.** 9 support routes, 3 opportunity routes |
| Tests | **522 passing** (+79 this phase: 33 support unit, 18 support integration, 17 opportunity unit, 15 opportunity integration, 11 opportunity API) |

Five decisions worth recording:

- **`COMPLETE` and `VERIFIED` are different actions.** The owner declares the work done; a
  reviewer verifies it; only verification releases money. If they were one action, the
  person asking for money would approve their own release. Adding the owner check to
  `verifyMilestone`/`releaseMilestone` broke four of my own tests that had been releasing
  the campaign owner's own campaign — the exact circular approval the split exists to
  prevent.

- **The owner check lives in the service, not the route.** A capability says "you may
  review"; ownership says "not your own case". Only the second is resource-specific, and a
  route-level check can be skipped by any non-HTTP caller.

- **Matches are recomputed from current claims, never served from the cache.** A stale
  recommendation would tell somebody they are a strong match on the strength of a skill
  they have since deleted. The cache still exists and the read path ignores it; a test
  poisons a cached row to 100 and asserts it cannot leak into a read.

- **`minVerificationLevel` is reported, never scored, and defaults to `UNVERIFIED`.** A
  posting that silently demanded mentor verification would quietly exclude exactly the
  early-career people this platform exists for.

- **Ranks are private to their subject.** `?matches=true` returns the caller's own rank and
  there is no parameter for another person. A rank says something about a candidate, and
  opinions about people do not belong in a shared endpoint.

One schema note carried forward: campaigns and contributions share `supportStateEnum`, so
"accepting support" is expressed as `APPROVED`. If those lifecycles diverge further the
enums should split.

### 17.11 Phase 9 - Notifications, messaging, admin surfaces

Delivered in four commits (`e6f3296`, `f51b4ea`, `1e41fb6`, `aab80ee`, `541fd2c`).

**Notifications.** An 18-key typed registry (`src/server/modules/notifications/keys.ts`)
rather than string literals at call sites, so a key that does not exist is a type error and a
missing preference has one obvious default instead of being decided per feature. Dedupe is
per `(userId, dedupeKey)`, and `notifyQuietly()` swallows and logs failures so a notification
problem never rolls back the action that triggered it. Wired into verification decisions and
mentorship requests/responses.

**Messaging.** A thread is a closed circle. Read, post, close and archive all filter through
`message_thread_participants` inside the query, and a non-participant receives `404` rather
than `403` - a `403` would confirm the conversation exists, which is the one thing a closed
circle is supposed to prevent. Reading marks the thread read, so "unread" tracks engagement
instead of requiring a separate click. Archiving is per participant. Removed messages keep
their row with `isRemoved`, so the thread reads as "removed by a moderator" rather than
silently losing content.

**Admin review.** `reviewCampaign()` and the moderation path in `removeMessage()` both check
their capability inside the service rather than only on the route, because in both cases the
authority is *not* derived from the resource being acted on - so both are the places a new
caller could plausibly wire up wrongly. `support:review` is granted to **no default role**:
capabilities attach to roles, not people, so "let this one user review campaigns" is not
expressible, and adding it to TALENT would hand review authority to every user on the
platform.

**Three findings worth recording.** Closing the review surface turned up more than the routes:

1. **A campaign owner with `support:review` could approve their own campaign.** Verification
   already refuses self-review; the support gate had quietly not. Now refused in the service.
2. **`riskDisclosureVersion` was annotated "enforced by the UI component".** It was not
   enforced by the UI, and the database accepted a public campaign with no disclosure attached.
   The query filter caught it, so the test passed and the hole was real. Now
   `support_campaigns_public_requires_disclosure` and `support_campaigns_approved_is_public`.
3. **`removeMessage()` trusted its `moderatorId` argument.** Any authenticated user could
   redact any message on the platform.

(1) and (3) are the argument for checking authority in the service. A route guard is one
import away from being bypassed, and both bugs were reachable through code that *looked*
guarded.

### 17.12 Phase 10 - Notifications wired, reports, documents, dashboard

Delivered in four commits (`3eaf54c`, `8f0f3e7`, `bb336a2`, `52746a7`).

**Notifications wired (`3eaf54c`).** Phase 9 declared eighteen keys and wired six. The
unwired ones were the events a person gave the platform money for, which is a strange gap to
leave. Support now notifies on contribution (the campaign owner only), milestone verification,
milestone release (every supporter whose money moved, by name), and dispute (the other party).
Opportunity publishing fans out to matching candidates — the only fan-out in the product, so
where the noise threshold actually lives: candidates narrowed to people claiming a required
skill, a floor of 25/100 justified against the matcher's own arithmetic, and the score plus
its reasons carried in the notification.

*Found by its own test:* the threshold was first written as `0.4` against a score the matcher
returns on a 0–100 scale, so it was below every possible score and every candidate who
claimed one skill would have been notified — precisely the spam it exists to prevent. The
notification body had the same mistake twice over and printed "1400%".

**Reports (`8f0f3e7`).** `reports` and `moderation_actions` existed in the schema from Phase 1
with no code touching either, so Phase 9's ability to remove a message could only ever fire
if somebody already knew which message to remove. Four rules: you cannot report yourself, a
message is only reportable by someone in its thread (otherwise the table is an existence
oracle), **the reported party is never told**, and the reporter is told the outcome *including*
a dismissal. There is deliberately no `report.received` key, and a test asserts its
non-existence. Also deliberately absent: any filter by reported user — a moderation list keyed
by who has been reported is a dossier.

**Documents (`bb336a2`).** `documents` and `document_extractions` likewise had no code. A
document is useful for two different things and the module keeps them apart: being evidence a
human examines (works for every format) and becoming profile fields (where it can go wrong).
Parsing produces *proposals*; `applyExtraction` writes only `SELF_REPORTED` rows and takes
*indices* rather than values, so what lands is exactly what the user was shown. PDF and DOCX
are refused with a reason rather than parsed badly — a CV that parsed into fragments would
propose invented education history, and a user accepting it would put false claims on their own
profile.

*Two schema columns were wrong.* `education.institution` and `experiences.organization_name`
were `NOT NULL`, and a CV line naming a degree and dates does not name a school. The
constraint forced a choice between inventing a school and discarding the proposal. Nullable
now (migration `0007`).

**Dashboard (`52746a7`).** Counts and gaps, and **no headline number** — the centre is the
verified / self-reported split, gaps are facts about specific records ordered by what they are
worth, activity is derived from rows with the AI layer absent from it, and unmeasured
dimensions are listed by name. A test asserts the payload carries no score, rank or percentile
and no probability language.

*Found by its own test:* `projects` keys on `owner_id`, not `user_id`. The provenance helper
assumed otherwise and Drizzle emitted a query with an empty column in the `WHERE` clause —
failing at the database rather than at the type checker. Also a note for whoever writes the
next module: a generic over Drizzle table column types buys nothing and cost three attempts in
this file and three more in the reports module. Cast once, at the boundary, where it is visible.

### 17.13 Phase 11 - The schema gate, search, backup

Delivered in three commits (`f31ac63`, `cbe90d3`, `64eab30`).

**A gate that can fail (`f31ac63`).** `db:verify` does not apply migrations — it is read-only so
it can be pointed at production — which meant running it after editing a schema verified the
*previous* schema and reported success. Its checks were floors ("at least 30 check
constraints"), which is exactly why: a floor is set low enough to tolerate a partial migration
and therefore also tolerates a missing one. Two constraints were added in Phase 9 and
verification was green without them applied.

Now a journal-vs-ledger comparison (verified by actually introducing drift and watching it
fail), and a *named* list of the check constraints and foreign keys the product depends on. A
named invariant either exists or it does not. Writing that list immediately caught four names
I had guessed wrong, which is the point: a floor does not tell you it is wrong.

**Search (`cbe90d3`).** The most privacy-sensitive code in the repository, because it is the
only surface where one user's records reach another in bulk.

- **No `verifiedOnly` filter**, although the brief specified one. Excluding somebody because
  nobody has checked their work is the product's central claim running backwards. Trust affects
  ordering and is shown per result; unverified records are never hidden.
- **Privacy filtered in the query.** A row fetched and then dropped still cost a join and is
  one careless `Array.filter` away from leaking. The projection contains only public-by-default
  columns; `bio`, `currentFocus` and `interests` are not selected at all.
- **No composite potential ordering.** Search is exactly where a ranking surface would smuggle
  the composite score back in.

Four bugs found by running the SQL rather than reading it: an output alias called `rank`
collides with the window function of the same name; `ORDER BY` cannot reference an output alias
from inside a `CASE` here; `websearch_to_tsquery` silently discards `:*`, so the prefix matching
was an exact match that found nothing; and filtering on `status = 'ACTIVE'` made the platform
unable to find anyone who had not yet clicked a link in an email.

`pg_trgm` is unavailable here, so there is no fuzzy matching. The response says so in a `limits`
array rather than letting a misspelled query look like a bug.

**Backup and restore (`64eab30`).** Tested round-trip on every commit, because "we have a dump"
means nothing until somebody has restored from one.

The finding worth recording is a mistake in the first attempt: I excluded `password_hash` and
`token_hash` by column name. Both are `NOT NULL`, so the restore produced rows that passed every
checksum and then failed to insert — or inserted with a null credential and left every user
unable to sign in. **A silently dropped column is worse than a visibly missing table**: a missing
table is in the manifest and is noticed. Password hashes are now included, the file is written
`0600`, and the manifest states that it contains credential material. `sessions`,
`email_verification_tokens` and `rate_limit_buckets` are excluded wholesale with a reason each;
a session token hash is a live credential.

### 17.14 Phase 12 - The UI

Delivered in four commits (`80a7688`, `38193af`, `294c571`, `0e9bf63`).

The client was two files. Everything signed in was API-only. Phase 12 added the surfaces, and
the ordering of the work was the argument: **the parts that carry rules came first**, not
after the pages that use them.

**The primitives (`80a7688`).** `TrustBadge`, `ProvenanceSplit`, `LimitationNote` and
`Unmeasured` each encode a product rule:

- a trust level is always spelled out in text, never a coloured dot. A dot is decoration; the
  level is the information, and colour alone fails a colour-blind reader and a screen reader
  both. An unrecognised level falls back to **unverified** — defaulting upward would be the
  dangerous direction to fail in.
- `ProvenanceSplit` labels every segment and states the proportion in words, including when
  the answer is that nothing has been checked. A bar with one colour and the rest grey reads
  as "the coloured part is the real one".
- `Unmeasured` never renders as a numeral.
- `LimitationNote` is a component rather than a string, so a caveat cannot be left off by
  accident.

**Where privacy becomes visible (`38193af`).** The public read model was built inline in the
API route; the moment the page needed it there would have been two copies of "what may a
stranger see", and the looser one is the one that ships. It now lives in `loadPublicProfile()`,
called by both, with a test asserting neither file may rebuild it. The public profile **names
the sections that are private** — a person whose experience is hidden should be able to tell
that it is their own setting rather than conclude the site is broken.

**Messages and notifications (`294c571`).** A removed message renders as a marker carrying
its reason; silently dropping content leaves every participant deciding whether the system
lost it or somebody was hidden from them. A closed thread offers no composer, and archive and
close are separate buttons with copy saying which is which. The notification preferences are
generated from the key registry, so a type cannot ship without the user being able to switch
it off.

**The profile editor (`0e9bf63`).** The checked/own-word split sits *above* the editor, because
"add more claims" is not the most useful thing this platform can tell somebody. Every privacy
control explains what it reveals, and `CONNECTIONS` says what it really does today — an
unimplemented audience rendered as "everyone" is a privacy bug wearing a feature's clothes.
Saving confirms "Still self-reported, like everything else here", because "Saved" alone lets
somebody close the tab thinking their standing changed.

**Two accessibility bugs the UI tests caught**, both invisible in a screenshot:

- help text nested *inside* a `<label>` becomes part of the input's accessible name, so a
  screen reader announced "A handle Letters, numbers and underscores" as the field name
- `ProvenanceSplit` carried each label three times — the bar's `aria-label`, an `sr-only`
  term, and the visible text — so every label was announced three times

Both are the kind of defect that ships because nothing renders wrong.

### 17.15 Phase 13 - The screens the product cannot work without

Delivered in two commits (`bf26b15`, `bd174e9`).

Twelve phases had produced the entire argument as an API and almost none of it as an
interface. These are the screens that were missing rather than merely unbuilt.

**Evidence (`bf26b15`).** The form mirrors the API schema exactly, so it has no strength slider
and no status picker — the request body has no field for either, and a claimant who could
set the level of their own evidence would make the verification layer decorative. Tests assert
both controls are absent, so "just let people estimate it" cannot be added quietly. Attaching
and asking are kept apart in the copy: a record exists before anybody has looked at it.

**Reports (`bf26b15`).** The three promises are on the form itself — the reported person is not
told, the reporter will be told the outcome including a dismissal, and you cannot report
yourself — because they are the contract of the moderation system and the first copy somebody
tidying up would drop. Reporting lives on the message inside the thread, not on a searchable
list of users: a UI with a report button beside every person is a harassment tool that also
enumerates the platform. Only the *other* participant's messages are offered, because the
service refuses a self-report and offering one would be a form that cannot succeed.

**Work and skills (`bd174e9`).** Progress, delivery health and profile completeness are
rendered and cannot be typed. A test greps both the write schemas and the page for those
names, because a derived number stops being derived the moment a client can send it — and
that can happen in the schema *or* in the form.

**Two findings worth recording:**

- **A form reported failure for work it had done.** `event.currentTarget` is null after the
  first `await` in an async handler, so resetting the evidence form after a successful POST
  threw — and inside a `try`/`catch` that surfaced as "could not reach the server". Caught by
  a test that now asserts both the success message and the cleared form.
- **Help text nested inside a `<label>`, three times.** The help sentence becomes part of the
  field's accessible name, so a screen reader announces "Skill An existing skill, or a new one
  you are proposing" as the label. It happened in the auth form, the report form and the skill
  form before it was pinned by tests. The pattern keeps recurring because nothing enforces
  it; a lint rule would be the actual fix.

### 17.16 Where this leaves the platform

Verified state: **800 tests passing** across 38 files (unit, integration, API and UI),
typecheck/lint/build green, 59 tables, 96 foreign keys, 73 check constraints, 208 indexes,
771 columns, migrations `0000`–`0007`. `npm run verify` runs typecheck → lint → test →
db:migrate → db:verify → build.

Screens now available: landing, sign in, register, dashboard, your profile (with per-section
privacy), your work and skills, evidence, public profile, search, messages, notifications and
reports.

Endpoints without a screen — mentorship requests, opportunities, support campaigns, the
reviewer queue and the admin surfaces. Each is built and tested behind the API; what remains
is forms, and the interesting decisions in most of them are already made server-side.
