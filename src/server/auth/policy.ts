import { and, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../lib/errors';
import type { Db } from '../db/client';
import { roleCapabilities, roles, userRoles } from '../db/schema/identity';
import type { Capability, RoleCode } from './capabilities';

/**
 * Authorization primitives.
 *
 * `AuthContext` is resolved once per request and then threaded explicitly into
 * services. No service ever re-reads the session, and no handler decides
 * authorization inline — they call `assertCan`, which is testable in isolation.
 */

export interface AuthContext {
  userId: string;
  email: string;
  displayName: string;
  handle: string;
  status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' | 'BANNED';
  emailVerified: boolean;
  roles: RoleCode[];
  capabilities: ReadonlySet<Capability>;
  sessionId: string;
}

/** Anonymous request context. Explicit, so `null` checks are unnecessary. */
export const ANONYMOUS: AuthContext | null = null;

export function isSuperuser(context: AuthContext): boolean {
  return context.roles.includes('ADMIN');
}

export function hasCapability(context: AuthContext, capability: Capability): boolean {
  if (isSuperuser(context)) return true;
  return context.capabilities.has(capability);
}

export function hasAnyCapability(context: AuthContext, capabilities: Capability[]): boolean {
  return capabilities.some((capability) => hasCapability(context, capability));
}

export function hasAllCapabilities(context: AuthContext, capabilities: Capability[]): boolean {
  return capabilities.every((capability) => hasCapability(context, capability));
}

/**
 * Assert a capability. Default-deny: unknown capability strings cannot be passed
 * because the parameter type is the `Capability` union.
 */
export function assertCan(context: AuthContext | null, capability: Capability): AuthContext {
  if (!context) throw AppError.unauthenticated();
  if (!hasCapability(context, capability)) {
    throw AppError.forbidden(`Missing required capability: ${capability}`);
  }
  return context;
}

/**
 * Ownership + capability check.
 *
 * This is the guard that prevents IDOR: having `projects:write:own` says nothing
 * about *whose* project, so the resource owner must also match.
 */
export function assertCanOn(
  context: AuthContext | null,
  capability: Capability,
  resourceOwnerId: string,
): AuthContext {
  const actor = assertCan(context, capability);
  if (actor.userId === resourceOwnerId) return actor;
  if (hasCapability(actor, 'projects:write:any')) return actor;
  if (isSuperuser(actor)) return actor;
  throw AppError.forbidden('You do not have access to this resource');
}

/** Load roles + capabilities for a user. Used at login and by the session resolver. */
export async function loadAuthorization(
  db: Db,
  userId: string,
): Promise<{ roles: RoleCode[]; capabilities: Set<Capability>; superuser: boolean }> {
  const rows = await db
    .select({
      roleCode: roles.code,
      isSuperuser: roles.isSuperuser,
      capability: roleCapabilities.capability,
    })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .leftJoin(roleCapabilities, eq(roleCapabilities.roleId, roles.id))
    .where(eq(userRoles.userId, userId));

  const roleSet = new Set<RoleCode>();
  const capabilitySet = new Set<Capability>();
  let superuser = false;

  for (const row of rows) {
    roleSet.add(row.roleCode as RoleCode);
    if (row.isSuperuser) {
      superuser = true;
      continue;
    }
    if (row.capability) capabilitySet.add(row.capability as Capability);
  }

  return { roles: [...roleSet], capabilities: capabilitySet, superuser };
}

export type LoadedAuthorization = Awaited<ReturnType<typeof loadAuthorization>>;

/** True when the user holds a superuser role (ADMIN). */
export function isSuperuserContext(authorization: LoadedAuthorization): boolean {
  return authorization.superuser;
}

/**
 * Guard used by services that operate on many users (admin lists, notification
 * fan-out): refuses to act on suspended/banned accounts.
 */
export function assertAccountUsable(context: AuthContext): void {
  if (context.status === 'SUSPENDED' || context.status === 'BANNED') {
    throw AppError.forbidden(
      `Account is ${context.status.toLowerCase()}. Contact support to restore access.`,
    );
  }
}

/** Batch capability lookup without N+1 queries (used by list endpoints). */
export async function filterByCapability<T>(
  db: Db,
  rows: T[],
  capabilityOf: (row: T) => { userId: string; requires: Capability[]; requiresAll?: boolean },
  db2?: Db,
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const client = db2 ?? db;
  const userIds = [...new Set(rows.map(capabilityOf).map((r) => r.userId))];

  const grants = await client
    .select({
      userId: userRoles.userId,
      roleCode: roles.code,
      isSuperuser: roles.isSuperuser,
      capability: roleCapabilities.capability,
    })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .leftJoin(roleCapabilities, eq(roleCapabilities.roleId, roles.id))
    .where(inArray(userRoles.userId, userIds));

  const byUser = new Map<string, { superuser: boolean; capabilities: Set<string> }>();
  for (const grant of grants) {
    const entry = byUser.get(grant.userId) ?? { superuser: false, capabilities: new Set<string>() };
    if (grant.isSuperuser) entry.superuser = true;
    if (grant.capability) entry.capabilities.add(grant.capability);
    byUser.set(grant.userId, entry);
  }

  return rows.filter((row) => {
    const requirement = capabilityOf(row);
    const entry = byUser.get(requirement.userId);
    if (!entry) return false;
    if (entry.superuser) return true;
    return requirement.requiresAll === true
      ? requirement.requires.every((capability) => entry.capabilities.has(capability))
      : requirement.requires.some((capability) => entry.capabilities.has(capability));
  });
}

/** Count a user's capabilities for display/debugging. */
export async function countUserCapabilities(db: Db, userId: string): Promise<number> {
  const result = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .innerJoin(roleCapabilities, eq(roleCapabilities.roleId, roles.id))
    .where(and(eq(userRoles.userId, userId)));
  return result[0]?.count ?? 0;
}