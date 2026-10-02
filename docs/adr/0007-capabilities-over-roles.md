# ADR-0007 — Capabilities instead of role checks

**Status:** Accepted · **Date:** 2026-10-02

## Context

The platform has five roles today and must "support adding new roles later". The naive approach is
to scatter `if (user.role === 'MENTOR')` checks through route handlers and UI components.

That approach fails in three ways that get worse as the product grows:

1. **It misses places.** Every new endpoint is another chance to forget a check. Access-control bugs
   come from omissions, not from wrong logic.
2. **It cannot express ownership.** "A mentor may edit their own availability" is one condition, but
   `role === 'MENTOR'` alone permits a mentor to edit anyone's availability.
3. **It makes new roles expensive.** A `RECRUITER` role would require auditing every route for a new
   string comparison — a code change with a real chance of missing one.

## Decision

Separate the two concepts.

- **Capabilities are code** (`src/server/auth/capabilities.ts`): a closed union of verbs like
  `projects:write:own`, `verification:review`, `support:contribute`. Handlers declare a capability;
  they never check a role.
- **Roles are data** (`roles` + `role_capabilities` tables): mapping capabilities to a role is a
  database row, seeded idempotently (89 grants across 4 non-admin roles).

Authorization runs through two chokepoints:

```ts
assertCan(context, 'projects:write:own');            // may they do this at all?
assertCanOn(context, 'projects:write:own', ownerId); // …on *this* resource?
```

`assertCanOn` is the IDOR guard: possessing a capability never implies authority over someone else's
resource. Both default-deny. `ADMIN` is a single explicit `is_superuser` database flag, so a
wildcard can never be granted implicitly to another role.

## Consequences

- Routes cannot accidentally skip authorization — it is part of the handler's type signature
  (`auth: AuthContext` is only available when the route declares it).
- Adding a role is a seed change, not a code change.
- Ownership is a first-class concern, so IDOR bugs have exactly one place to occur.
- Capability strings are a closed union, so a typo is a compile error rather than a silently denied
  permission.
- Cost: an extra indirection, and new features must be classified against the capability list before
  they can be implemented.