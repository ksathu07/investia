# INVESTIO — Security

Threat model and the controls that address each threat. Anything marked **implemented** exists in
code and is covered by tests; anything marked **planned** is a Phase 13 commitment.

---

## 1. Threat model

| # | Threat | Primary controls |
| --- | --- | --- |
| T1 | Credential stuffing / brute force | Per-IP rate limit, account lockout, password policy, enumeration resistance |
| T2 | Session theft or fixation | Opaque hashed tokens, `HttpOnly`, rotation, absolute + idle expiry, revocation |
| T3 | CSRF | Double-submit cookie + `Origin`/`Sec-Fetch-Site` verification, `SameSite=Lax` |
| T4 | XSS | React escaping, strict CSP, no `dangerouslySetInnerHTML` in app code, input sanitisation |
| T5 | SQL injection | Parameterised Drizzle queries only; no string-built SQL; `sql.raw` banned in app code |
| T6 | Broken access control (IDOR) | Capability + ownership checks in every service; default deny |
| T7 | Mass assignment / privilege escalation | Strict Zod schemas rejecting unknown fields; `ADMIN` not self-assignable |
| T8 | Malicious uploads | MIME allow-list **plus** magic-byte sniffing, size cap, non-executable storage, random keys, traversal-proof path resolution |
| T9 | Path traversal | Server-generated storage keys; normalised paths re-checked against the storage root |
| T10 | Information disclosure in errors | Single error mapper; no stack traces, SQL or driver messages to clients |
| T11 | AI hallucination as fact | Grounding check strips unresolved evidence; claims without evidence rejected |
| T12 | Prohibited AI output | Financial-promise, protected-attribute and advisory-only guardrails |
| T13 | Support flows used as securities | Abstract support model; forbidden columns asserted absent by `db:verify` |
| T14 | Demo data in production | Seed refuses when `NODE_ENV=production`; `isDemo` flags on all demo rows |
| T15 | Audit tampering | `audit_logs` is append-only; the application has no update or delete path |

---

## 2. Authentication

### Password storage — implemented

- **scrypt** (N=2^15, r=8, p=1, 64-byte output, 16-byte random salt), OWASP-approved and memory-hard.
- Stored self-describing: `scrypt$v1$N$r$p$salt$hash`, so parameters can be raised without a migration.
- `password_version` enables a transparent incremental upgrade to Argon2id (re-hash on next login).
- `AUTH_PEPPER` is mixed in and **mandatory in production** — the app refuses to boot without it.
- Verification uses constant-time comparison and fails closed on any unrecognised digest format.

*Why scrypt over Argon2id:* Argon2id is the stronger primitive, but it requires a native build that
can fail on a different Node ABI. scrypt is in the Node core, so `npm ci` cannot break, and it is
still memory-hard. The versioning column makes the stronger primitive a drop-in later.

### Sessions — implemented

- 32-byte random opaque token; the database stores **only SHA-256**, so a dump cannot be replayed.
- Cookie: `HttpOnly; Secure (prod); SameSite=Lax; Path=/`, absolute `Expires`.
- Idle expiry **and** absolute lifetime, both enforced server-side; activity cannot extend past the
  absolute deadline.
- Rotation on login and privilege change; `rotated_from` records the lineage.
- Instant revocation — deleting the row logs the device out everywhere.
- **A password reset revokes every session**, because a reset usually means the account may be
  compromised.
- Suspended/banned/deactivated accounts cannot resolve a session, even with a valid token.

### Account protection — implemented

- Per-IP and per-user rate limits on `auth` routes (`AUTH_RATE_LIMIT_MAX`, default 5/min).
- Lockout after `LOGIN_MAX_ATTEMPTS` failures for `LOGIN_LOCKOUT_MINUTES`.
- **Enumeration resistance:** identical status, code and message for unknown account and wrong
  password; a throwaway hash is computed for unknown accounts to equalise timing.
- Progressive password re-hash on login when parameters change.

---

## 3. Authorization

Roles are **data**; capabilities are **code**. Routes declare a capability; services additionally
check ownership.

```ts
assertCan(context, 'projects:write:own');           // may they do this at all?
assertCanOn(context, 'projects:write:own', ownerId); // …on *this* resource?
```

`assertCanOn` is the IDOR guard: possessing a capability never implies authority over someone else's
resource. Unknown capability strings cannot be passed, because the parameter is a union type.
Superuser (`ADMIN`) is a single explicit database flag, never an implicit wildcard grant.

**Adding a role later** is a seed change (`role_capabilities` row), not a code change.

---

## 4. Input validation — implemented

- Every request body, query string and path parameter is validated with a strict Zod schema.
- **Unknown fields are rejected**, not ignored — this is what blocks mass assignment such as
  sending `{"role": "ADMIN"}` at registration.
- Bodies have a hard byte cap; `Content-Type` must be `application/json` (a `text/plain` JSON body
  is a classic CSRF/content-type-confusion vector).
- Enums come from the database, so API validation and DB constraints cannot drift.

## 5. CSRF — implemented

Double-submit cookie plus origin verification:

1. `Origin` must be the app's own origin or an allow-listed one.
2. `Sec-Fetch-Site: cross-site` is rejected.
3. The `investio_csrf` cookie value must equal the `X-CSRF-Token` header (constant-time compare).

Requests carrying an `Authorization` header are exempt: a browser cannot be tricked into sending a
header it does not have.

## 6. Response headers

`Content-Security-Policy` (no third-party origins; `frame-ancestors 'none'; object-src 'none'`) ·
`X-Content-Type-Options: nosniff` · `X-Frame-Options: DENY` · `Referrer-Policy` ·
`Permissions-Policy` · `Cross-Origin-Opener-Policy: same-origin` · `powered-by` disabled.

## 7. Uploads — implemented

| Control | Detail |
| --- | --- |
| Type allow-list | From `ALLOWED_UPLOAD_MIME`; cannot be widened by the client |
| Magic-byte sniffing | Content-derived type, independent of the declared `Content-Type` |
| Size cap | `MAX_UPLOAD_BYTES` (10 MiB default) |
| Storage keys | Server-generated (`u/<userId>/<uuid>.<ext>`); the client filename is metadata only |
| Traversal defence | Paths normalised and re-checked to stay inside the storage root |
| Storage mode | Files written `0o640` into a non-executable directory |
| Scope | Keys are namespaced per user, so cross-user reads are structurally impossible |

## 8. Secrets — implemented

- Environment-only. `src/server/lib/env.ts` validates the whole contract with Zod at boot.
- **The application refuses to start** in production with a missing or weak `AUTH_SECRET` /
  `AUTH_PEPPER`, a non-Postgres driver, or demo seeding enabled.
- `.env` is git-ignored; `.env.example` documents every variable with no real values.
- Logger redacts `password`, `token`, `apiKey`, `authorization`, `cookie` and nested variants.
- Audit metadata is sanitised: any key resembling a credential becomes `[redacted]`.

## 9. Audit logging — implemented

Append-only `audit_logs` records actor, action, target, outcome, `requestId`, IP, user agent and an
optional field-level diff. Written for authentication, authorization decisions, verification,
support state changes, moderation and admin actions. The module has no update or delete path, and
audit failures are logged without failing the request they describe.

## 10. Compliance position

INVESTIO models **support**, not securities. There are no `equity`, `ownership`, `share_*`,
`valuation`, `dividend`, `roi` or `expected_return` columns — asserted on every `db:verify` run.
`FINANCIAL_INVESTMENT_DISABLED` exists as an explicit named state so that enabling a regulated model
is a deliberate, reviewed change. No surface displays a guaranteed or projected return.

## 11. Planned (Phase 13)

Dependency pinning with lockfile verification · CSP nonce migration to remove `unsafe-inline` ·
security headers test suite · abuse monitoring dashboards · `Content-Security-Policy-Report-Only`
telemetry · account deletion / export flows · penetration test · file-on-access malware scanning
hook for the storage driver · formal threat-model review with an external party.

## 12. Reporting a vulnerability

Report privately to the maintainers. Do not open a public issue for an exploitable finding.
Include reproduction steps, affected endpoint and the impact you observed.