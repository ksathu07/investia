# ADR-0006 — Abstract support/capital model, financial investment disabled

**Status:** Accepted · **Date:** 2026-10-02

## Context

The product concept is "people investing in people", and investors must be able to support talent
and projects. But whether a given support arrangement is legally a security, a donation, a grant or
something else depends on jurisdiction, and the requirements explicitly forbid implementing legally
binding securities transactions without regulatory input that has not been provided.

The dangerous failure mode is quiet drift: a column named `equity` gets added for "later", then
something starts displaying a return, and the platform has become a securities offering without
anyone deciding that.

## Decision

Model **support**, not securities, and make the boundary structural rather than aspirational.

`support_kind` is one of: `SPONSORSHIP`, `GRANT`, `MILESTONE_SUPPORT`, `MENTORSHIP`, `IN_KIND`,
`ADVISORY`, and `FINANCIAL_INVESTMENT_DISABLED`.

The last value is an explicit named state. Enabling a regulated model later is therefore a
deliberate change — new enum value, legal sign-off, provider integration — not an accidental drift.

Deliberate omissions from the schema, asserted absent on every `npm run db:verify` run:
`equity`, `ownership`, `share_*`, `valuation`, `dividend`, `roi`, `expected_return`, `profit_share`,
`success_probability`, `chance_of`, `credit_score`.

Support releases against **verified milestone completion**, not elapsed time and not self-declaration:
a milestone can only be verified when evidence exists. Contributions support both monetary and
in-kind forms. Disputes are first-class, with a one-open-dispute-per-contribution constraint and an
immutable transition journal.

Money is recorded as *received support*. No surface displays a guaranteed or projected return.

## Consequences

- The platform can support talent immediately without any regulatory exposure.
- A schema test and a migration verifier make violations impossible to introduce silently — the guard
  is executable, not a review convention.
- State transitions are validated by a pure function with an explicit adjacency map, so illegal
  transitions return `409` and are covered by tests.
- Payments are abstracted behind a `paymentProvider` / `providerRef` boundary; idempotency keys and
  unique indexes make webhook retries and double submission safe.
- If a regulated investment model is ever added, it is a new, separately reviewed module rather than a
  modification of this one.