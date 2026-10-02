# ADR-0001 — Greenfield build

**Status:** Accepted · **Date:** 2026-10-02

## Context

The repository audit (`docs/INVESTIO_ARCHITECTURE.md` §1) found exactly one file:
`INVESTIA.pptx`, a marketing deck. There was no framework, no source code, no database, no
authentication, no tests and no documentation. Git was not initialised.

## Decision

Build the application from scratch. The instruction "do not unnecessarily rewrite working code"
does not apply, because there is no working code to preserve.

## Consequences

- The reuse discipline applies prospectively: every architectural decision now has to justify itself
  against the module conventions in `docs/INVESTIO_ARCHITECTURE.md` §3.2, rather than against
  inherited structure.
- Because there is no compatibility constraint, the schema, the API conventions and the module
  boundaries could be designed coherently from the requirements instead of around accidents.
- The product brief (not the deck) is the authoritative specification.