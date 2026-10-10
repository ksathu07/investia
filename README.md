# INVESTIO

**PEOPLE INVESTING IN PEOPLE.**

An intelligent infrastructure for discovering, developing, verifying and supporting human
potential — built on evidence, not prediction.

> INVESTIO does not estimate anyone's future, assign a probability of success, or estimate
> financial returns. Every intelligence output carries its evidence, confidence, uncertainty,
> explanation and limitations. See [docs/AI_ARCHITECTURE.md](docs/AI_ARCHITECTURE.md).

---

## Status

Phases 0–13 are complete, verified and committed. The table below is the honest state of the
repository — nothing is claimed that is not built and tested.

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Repository audit + architecture | **Done** — [docs/INVESTIO_ARCHITECTURE.md](docs/INVESTIO_ARCHITECTURE.md) |
| 1 | Scaffold, schema, migrations, logging, health | **Done** — 59 tables, verified |
| 2 | Authentication, sessions, RBAC | **Done** |
| 3 | Profile, projects, skills, milestones | **Done** — 19 live endpoints |
| 4 | Evidence + verification trust layer | **Done** - append-only ledger, revocation |
| 5 | AI Twin + AI layer | **Done** — deterministic offline provider, prompt registry, grounding, versioned twin |
| 6 | Human Potential Engine | **Done** — 13 inspectable dimensions, multi-label patterns, no composite score |
| 7 | Mentorship | **Done** — explained matching, consent-first requests, feedback as evidence |
| 8 | Opportunities + support | **Done** — explained matching, release only against verified work |
| 9 | Notifications, messaging, admin review | **Done** — 18-key registry, closed-circle threads, campaign review gate |
| 10 | Remaining notifications, reports, documents, dashboard | **Done** — moderation intake, proposals-never-asserts, no headline number |
| 11 | Schema gate, search, backup/restore | **Done** — gate can fail, privacy-filtered search, verified round-trip |
| 12 | UI | **Done** — landing, auth, dashboard, profile, search, messages, notifications |
| 13 | Evidence, reports, work, skills | **Done** — no self-assessed trust anywhere in a form |

Screens: `/`, `/login`, `/register`, `/dashboard`, `/profiles/me`, `/work`, `/evidence`,
`/u/:handle`, `/search`, `/messages`, `/notifications`, `/reports`.

`npm run verify` (typecheck → lint → test → db:migrate → db:verify → build) is the gate that must
pass before any phase is called done. **Currently: 800 tests passing, 0 lint errors, 0 type
errors, build green.**

---

## What works today

| Area | Endpoints |
| --- | --- |
| Health | `GET /api/health` |
| Auth | `POST /api/auth/register\|login\|logout`, `GET /api/auth/session` |
| Profile | `GET\|PATCH /api/profiles`, `GET\|PUT /api/profiles/privacy`, `GET /api/profiles/:handle` |
| Records | `/api/education`, `/api/experiences`, `/api/achievements`, `/api/goals` (+ `/:id` each) |
| Skills | `GET\|POST /api/skills`, `GET\|POST /api/user-skills`, `PATCH\|DELETE /api/user-skills/:id` |
| Projects | `GET\|POST /api/projects`, `GET\|PATCH\|DELETE /api/projects/:id` |
| Milestones | `GET\|POST …/milestones`, `PATCH\|DELETE …/milestones/:milestoneId`, `POST …/milestones/reorder` |
| Members | `GET\|POST …/members` |
| Evidence | `GET\|POST /api/verification/evidence`, `GET\|POST /api/projects/:id/evidence` |
| Verification | `GET\|POST /api/verification/submissions`, `GET\|POST /api/verification/submissions/:id`, `POST /api/verification/records/:recordId/revoke` |
| Potential | `GET /api/potential`, `POST /api/potential/recompute` |
| Opportunities | `GET\|POST /api/opportunities`, `GET\|PATCH /api/opportunities/:id` |
| Support | `GET\|POST /api/support/campaigns`, `GET /api/support/campaigns/:id`, `POST …/contribute`, `POST …/milestones`, `POST /api/support/milestones/:id/{start,complete,verify,release}` |
| Mentorship | `GET\|PUT /api/mentors`, `GET /api/mentors/suggestions?skills=…`, `GET\|POST\|PATCH\|DELETE /api/mentors/requests` |
| AI Twin | `GET /api/ai-twin`, `POST /api/ai-twin/regenerate`, `GET /api/ai-twin/versions` |
| Messaging | `GET\|POST /api/messages`, `GET\|POST\|PATCH\|DELETE /api/messages/:id` |
| Notifications | `GET\|PATCH /api/notifications`, `GET\|PUT /api/notifications/preferences` |
| Admin review | `GET /api/admin/support/campaigns`, `POST /api/admin/support/campaigns/:id/review`, `POST /api/admin/messages/:id/remove` |
| Reports | `GET\|POST /api/reports`, `GET /api/reports/:id`, `GET /api/admin/reports`, `POST /api/admin/reports/:id/resolve` |
| Documents | `GET\|POST /api/documents`, `GET\|DELETE /api/documents/:id`, `GET\|POST\|PATCH\|DELETE /api/documents/:id/extraction` |
| Dashboard | `GET /api/dashboard` |
| Search | `GET /api/search?q=&types=&skills=` |

Ten properties hold across all of it:

1. **Derived values cannot be forged.** `profileCompletion`, `milestoneProgressPercent` and
   `healthScore` are computed from real rows by `computeProjectHealth` / `computeProfileCompletion`
   and are absent from every write schema.
2. **Privacy is enforced by omission.** A hidden profile section is absent from the payload, not
   merely unrendered.
3. **Ownership is a separate check from capability**, so possessing `projects:write:own` never
   grants access to somebody else's project.
4. **Trust is derived, never assigned.** A claim's verification level is the highest APPROVED,
   non-revoked, non-expired decision on an append-only ledger. Nobody - including an admin and
   including the claimant - can set it directly, and revoking an approval lowers it automatically.
5. **A claim's trust is not its evidence's trust.** Approving one document raises that document's
   status only. Other artefacts on the same claim stay self-reported until somebody checks them,
   because reporting "4 verified documents" when one was examined is the exact lie this product
   exists not to tell. Equally, a reviewer may only attest with a method their role entitles
   them to: a mentor cannot verify on an organization's behalf.
7. **Support is never an investment.** Money is recorded as *received support* against a
   milestone of work, and is released only when that work has been **verified** by somebody
   other than the person who asked for the money. Campaign copy promising a return is
   rejected, a release ladder totalling over 100% is refused, and monetary support is
   impossible without a connected payment provider.
8. **There is no composite potential score.** The engine reports 13 named dimensions, each with the
   full formula behind it and its own limitations, plus multi-label patterns that always state what
   argues against them. A dimension with nothing measurable scores `null`, never `0` — "never
   assessed" is not "assessed as nothing". Grades enter as one capped, saturating input and cannot
   out-weigh demonstrated work.
9. **The AI layer degrades, it never fabricates.** There is a deterministic offline provider, so the
   product works with no API key; when a model is unavailable its output is replaced by a computed
   one and the result is flagged `degraded`. Every model claim is grounded: a citation that does not
   resolve to real evidence is stripped, and a claim left with nothing is rejected rather than
   published. The twin is a versioned snapshot keyed by a content hash, so regenerating an unchanged
   profile writes nothing.
10. **Every mutation is validated, authorized, rate-limited and audited** by one pipeline that a
    handler cannot opt out of.
11. **A thread is a closed circle.** Reading, posting and archiving require participation, checked
    inside the query. A non-participant gets `404`, not `403` — a `403` would confirm the
    conversation exists. Moderators are the deliberate exception: they need
    `moderation:manage`, not participation, and gain no read access to threads they are not in.
12. **Authority is checked in the service, not only on the route.** Where a permission comes from a
    role rather than from the resource being acted on — reviewing a campaign, removing a message,
    resolving a report — the check lives in the service. A campaign owner holding `support:review`
    cannot approve their own campaign, and `riskDisclosureVersion` is a database constraint rather
    than something a UI component remembers to render. Both were real holes; both are why.
13. **Reporting is invisible to the reported party.** Anyone may file a report; nobody is told they
    were reported, because the only response that helps is changing behaviour. The reporter is told
    the outcome, including a dismissal — being told "we looked and it was fine" is different from
    being left in silence, and silence is how people stop reporting.
14. **A document proposes; it never asserts.** Uploading a CV produces *suggestions* for your
    profile, each carrying the line it came from. You accept them one at a time, and everything
    they create is **self-reported**. An upload can never make anything verified — only somebody
    else examining something can.
15. **There is no headline number.** The dashboard leads with the split between what somebody else
    has checked and what is your own word, plus gaps that are each a fact about a specific record.
    Dimensions with no data are listed as unmeasured, never as zero.
16. **Search hides nothing and filters on trust in no way.** There is deliberately no
    `verifiedOnly` parameter: dropping somebody from results because nobody has checked their
    work would be the product's central claim running backwards. Trust changes ordering and is
    shown on every result. Profile privacy is applied inside the search query, so a hidden
    section is never selected and then filtered away.
17. **A backup that verifies is one that was tested.** `db:restore` round-trips against a real
    database on every commit, and the manifest names what it excludes — `sessions`, pending
    verification tokens and rate-limit counters, each with a reason. Password hashes *are*
    included: without them the restored database has nobody who can sign in, and the file is
    written `0600` instead.
18. **There is nowhere to type a derived number.** Milestone progress, delivery health,
    profile completeness and evidence strength are computed from the rows underneath them, and
    the write schemas have no field for any of them. Neither do the forms — there is no
    strength slider and no status picker on the evidence screen, and a test greps both layers
    for those names. A derived number stops being derived the moment a client can send it.
19. **Reporting is invisible to the reported party, and the promise is on the form.** The three
    things a reporter is entitled to know — that the other person will not be told, that they
    will be told the outcome including a dismissal, and that they cannot report themselves —
    are written on the form rather than behind a policy link.

---

## What is deliberately not built

Several of these were specified. Each refusal is recorded in the code where the next person
will find it, not just here.

| Absent | Why |
| --- | --- |
| A composite potential score | The engine refuses to produce one; search and the dashboard refuse to smuggle one back in |
| A ranking, leaderboard or percentile | A ranking surface is how "unverified means does-not-count" gets reintroduced quietly |
| `verifiedOnly` search filter | Specified in the brief, refused in Phase 11 — it inverts the product's central claim |
| PDF/DOCX text extraction | No parser in the dependency tree, and a fragile extractor proposes invented career history |
| Hosted AI providers | Registered, but throwing a typed error rather than returning a fake result |
| `pg_trgm` fuzzy search | Unavailable in PGlite; the API says so in a `limits` array rather than pretending |
| "You were reported" notifications | The reported party's only useful response is to change behaviour |
| Filtering moderation logs by reported user | A moderation list keyed by who has been reported is a dossier |

---

## Stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19 |
| Language | TypeScript `strict` + `noUncheckedIndexedAccess` |
| Database | PostgreSQL 15+ via Drizzle ORM |
| Dev/test database | PGlite (embedded Postgres WASM) — no Docker required |
| Validation | Zod 4 |
| Auth | Server-side sessions + scrypt password hashing |
| Authorization | Capability-based RBAC |
| AI | Provider abstraction (heuristic / DeepSeek / Nemotron / OpenAI) |
| Styling | Tailwind CSS v4 |
| Tests | Vitest against a real database |

---

## Quick start

```bash
npm install
cp .env.example .env        # works as-is for local development

npm run db:migrate          # apply schema + reference data (roles, skills)
npm run db:verify           # assert the schema is correct and compliant

npm run dev                 # http://localhost:3000
```

Verify the running instance:

```bash
curl http://localhost:3000/api/health
```

### Create an account

```bash
curl -X POST http://localhost:3000/api/auth/register \
  -H 'Content-Type: application/json' \
  -c cookies.txt \
  -d '{"email":"you@example.com","password":"a-strong-passphrase-here","displayName":"Your Name","handle":"yourhandle","roles":["TALENT"],"acceptTerms":true}'
```

Subsequent writes require the CSRF token returned by `/api/auth/session` in the
`X-CSRF-Token` header.

---

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm run verify` | typecheck → lint → test → db:migrate → db:verify → build (the phase gate) |
| `npm run db:migrate` | Apply pending migrations and seed reference data |
| `npm run db:verify` | Read-only schema check. Verifies the migration ledger and named invariants; does **not** apply migrations |
| `npm run db:backup` | Logical backup with per-table checksums. Writes mode `0600`; the file contains password hashes |
| `npm run db:restore` | Restore from a backup. Verifies checksums before writing; refuses a populated target without `--force` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint, zero warnings tolerated |
| `npm test` | Unit + integration + API tests |
| `npm run db:migrate` | Apply migrations and reference data |
| `npm run db:verify` | Assert schema correctness, compliance and AI-safety invariants |
| `npm run db:generate` | Generate SQL from the Drizzle schema |
| `npm run db:seed:demo` | Seed DEMO data (refuses in production) |

---

## Architecture in one diagram

```
Person ──▶ Evidence ──▶ Human Potential Intelligence ──▶ Projects / Skills / Growth
                              │                                    │
                              ▼                                    ▼
                        AI Twin (versioned)              Verification (trust ladder)
                                     │                            │
                                     └──────────┬─────────────────┘
                                                ▼
                          Mentorship · Opportunities · Support (milestone-based)
                                                │
                                                ▼
                                       Measurable progress
```

Rules that hold everywhere:

1. **No AI claim without evidence.** Unresolvable evidence references are stripped and the claim's
   confidence downgraded; claims with no surviving evidence are rejected.
2. **No probability of an outcome.** Scores exist only on named, inspectable dimensions.
3. **No financial return claims.** Support is modelled abstractly; there is no equity, ownership
   or ROI anywhere in the schema, and a test enforces it.
4. **No trusted client.** Every request is validated, authorized and audited server-side.

---

## Documentation

| Document | Contents |
| --- | --- |
| [docs/INVESTIO_ARCHITECTURE.md](docs/INVESTIO_ARCHITECTURE.md) | Repository audit, target architecture, phased plan, risks |
| [docs/DATABASE.md](docs/DATABASE.md) | Full schema reference, indexing strategy, invariants |
| [docs/API.md](docs/API.md) | Endpoint contracts, conventions, errors |
| [docs/AI_ARCHITECTURE.md](docs/AI_ARCHITECTURE.md) | Provider abstraction, grounding pipeline, Potential Engine maths, guardrails |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model and controls |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Environments, configuration, operational runbooks |
| [docs/PRODUCT.md](docs/PRODUCT.md) | Product principles and the module map |
| [docs/adr/](docs/adr/) | Architecture decision records |

---

## Repository layout

```
src/
  app/            Next.js routes (UI + /api). Thin adapters only.
  components/     Presentational components.
  server/         Backend core — never imported by client components.
    db/           Schema, migrations, repositories, raw SQL helpers.
    auth/         Passwords, sessions, capabilities, policy.
    modules/      One folder per business module (schemas / policy / service / queries).
    ai/           Provider abstraction, prompt registry, guardrails.
    http/         Pipeline: requestId → CSRF → session → rate limit → auth → handler.
    lib/          Env, errors, logging, storage, mail.
scripts/          migrate, verify, seed.
tests/            unit · integration · api · ui
```

## Licence

Private. All rights reserved.