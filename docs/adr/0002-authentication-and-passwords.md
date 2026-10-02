# ADR-0002 — Authentication and password hashing

**Status:** Accepted · **Date:** 2026-10-02

## Context

Authentication is the part of a platform like this that cannot be retrofitted cheaply: a breach of
the session model or the password store is not something a later refactor can undo. Two questions
had to be answered before writing code.

## Decision

**1. Hand-rolled server-side sessions instead of an auth framework.**

The obvious candidate, Auth.js, was still in beta for the target Next.js version. Adopting a beta
security primitive for the foundation of the product is a risk that is hard to reverse. More
importantly, the requirements here are specific: role-gated capability checks, rotation on privilege
change, global revocation, and an audit trail of authentication events. Owning the session layer
makes those auditable end to end.

Implementation:
- 32-byte random opaque token in the cookie; **only SHA-256 of the token is stored**, so a database
  dump cannot be replayed as a login.
- Absolute *and* idle expiry, both enforced server-side; activity cannot extend past the absolute
  deadline.
- Rotation on login and on privilege change, with `rotated_from` lineage for compromise tracing.
- Deleting a row revokes instantly. A password reset revokes every session.
- Deliberately **not JWT**: stateless tokens cannot be revoked, and revocation is a requirement here.

**2. scrypt rather than Argon2id.**

Argon2id is the stronger primitive. It was rejected because it requires a native module, so
`npm ci` can fail on a different Node ABI or platform — an unacceptable build fragility for the
first commit of a security-critical system. scrypt is memory-hard, OWASP-approved, and lives in the
Node core.

The gap is closed structurally rather than ignored: the digest is self-describing
(`scrypt$v1$N$r$p$salt$hash`) and `users.password_version` exists, so parameters can be raised and
the algorithm migrated to Argon2id with a transparent re-hash on next login. No user impact, no
migration.

`AUTH_PEPPER` is mixed in and mandatory in production — the application refuses to boot without it.

## Consequences

- More code to own and keep correct (login, lockout, expiry, rotation, cookie flags). Mitigated by
  46 tests that cover enumeration resistance, lockout, expiry, idle timeout, suspension, logout,
  reset-revokes-all, and RBAC capability isolation.
- The CSRF and cookie-flag logic is small, explicit and directly testable — arguably an advantage
  over a framework's defaults, which are usually the least-understood part of a stack.
- Argon2id remains a one-file change whenever it is wanted.