# INVESTIO

**PEOPLE INVESTING IN PEOPLE.**

An intelligent infrastructure for discovering, developing, verifying and supporting human
potential — built on evidence, not prediction.

> INVESTIO does not estimate anyone's future, assign a probability of success, or estimate
> financial returns. Every intelligence output carries its evidence, confidence, uncertainty,
> explanation and limitations. See [docs/AI_ARCHITECTURE.md](docs/AI_ARCHITECTURE.md).

---

## Status

Phases 0–2 are complete, verified and committed. The table below is the honest state of the
repository — nothing is claimed that is not built and tested.

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Repository audit + architecture | **Done** — [docs/INVESTIO_ARCHITECTURE.md](docs/INVESTIO_ARCHITECTURE.md) |
| 1 | Scaffold, schema, migrations, logging, health | **Done** — 58 tables, verified |
| 2 | Authentication, sessions, RBAC | **Done** — 46 tests passing |
| 3 | Profile, projects, skills | Not started |
| 4 | Evidence + verification | Not started (schema + services exist) |
| 5 | AI Twin | Not started (schema exists) |
| 6 | Human Potential Engine | Not started (schema exists) |
| 7–14 | Learning, mentors, opportunities, support, dashboards, admin, notifications, testing, deployment | Not started (schema exists) |

`npm run verify` is the gate that must pass before any phase is called done.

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
| `npm run verify` | typecheck → lint → test → build (the phase gate) |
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