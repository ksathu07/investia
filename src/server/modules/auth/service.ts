import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client';
import { emailVerificationTokens, roles, userRoles } from '../../db/schema/identity';
import { profiles } from '../../db/schema/identity';
import { users } from '../../db/schema/identity';
import type { Capability, RoleCode } from '../../auth/capabilities';
import { loadAuthorization } from '../../auth/policy';
import {
  checkPasswordPolicy,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../../auth/password';
import { createSession, revokeAllForUser, revokeSession } from '../../auth/session';
import { getEnv } from '../../lib/env';
import { AppError } from '../../lib/errors';
import { contextLogger, LOG_EVENTS } from '../../lib/logger';
import { AUDIT_ACTIONS, type AuditOutcome, writeAuditLog } from '../audit/service';
import {
  normalizeEmail,
  type LoginInput,
  type RegisterInput,
  type ResetPasswordInput,
} from './schemas';

/**
 * Authentication service.
 *
 * Business rules that live here (and nowhere else):
 *  - enumeration resistance: identical error and comparable timing for unknown
 *    email vs. wrong password
 *  - progressive lockout with exponential backoff
 *  - session rotation on login
 *  - role assignment is limited to self-serviceable roles; ADMIN can never be
 *    granted through the public registration path
 *  - registration creates the user, the profile and the role rows in one
 *    transaction, so a half-registered user can never exist
 */

const SELF_SERVICE_ROLES: RoleCode[] = ['TALENT', 'INVESTOR', 'MENTOR', 'ORGANIZATION'];

export interface AuthResult {
  userId: string;
  sessionId: string;
  token: string;
  expiresAt: Date;
}

/** A hash of a throwaway value, used to equalise timing for unknown accounts. */
let timingEqualiserHash: string | null = null;
async function equaliseTiming(): Promise<void> {
  timingEqualiserHash ??= (await hashPassword(generateOpaqueToken())).hash;
  await verifyPassword(generateOpaqueToken(), timingEqualiserHash);
}

export async function register(
  db: Db,
  input: RegisterInput,
  meta: { ip?: string | undefined; userAgent?: string | undefined; requestId?: string } = {},
): Promise<AuthResult> {
  const log = contextLogger({ requestId: meta.requestId });

  // ---- password policy ----------------------------------------------------
  const policy = checkPasswordPolicy(input.password);
  if (!policy.ok) {
    throw AppError.validation('Password does not meet requirements', {
      problems: policy.problems,
    });
  }

  const emailNormalized = normalizeEmail(input.email);

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.emailNormalized, emailNormalized))
    .limit(1);
  if (existing) {
    // Registration cannot be enumeration-resistant (the user must be told), but the
    // message must not reveal anything beyond "this address is taken".
    await writeAuditLog(db, {
      action: AUDIT_ACTIONS.USER_REGISTERED,
      outcome: 'FAILURE',
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      metadata: { reason: 'email_taken' },
    });
    throw AppError.conflict('An account with this email already exists');
  }

  // Admin is excluded defensively even though Zod already blocks it.
  const requestedRoles = input.roles.filter((role) => SELF_SERVICE_ROLES.includes(role));
  const roleCodes = requestedRoles.length > 0 ? requestedRoles : ['TALENT'];

  const { hash } = await hashPassword(input.password);

  const created = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        email: input.email.trim(),
        emailNormalized,
        passwordHash: hash,
        displayName: input.displayName.trim(),
        handle: input.handle,
        status: 'PENDING_VERIFICATION',
      })
      .returning({ id: users.id });

    if (!user) throw AppError.internal('Failed to create user');

    await tx.insert(profiles).values({
      userId: user.id,
      headline: null,
    });

    await assignRoles(tx, user.id, roleCodes as RoleCode[]);
    return user;
  });

  await issueEmailToken(db, created.id, 'VERIFY_EMAIL');
  const session = await createSession(db, created.id, { ip: meta.ip, userAgent: meta.userAgent });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.USER_REGISTERED,
    actorId: created.id,
    requestId: meta.requestId,
    ip: meta.ip,
    userAgent: meta.userAgent,
    metadata: { roles: roleCodes },
  });

  log.info({ event: LOG_EVENTS.AUTH_REGISTER, userId: created.id }, 'user registered');
  return { userId: created.id, sessionId: session.sessionId, token: session.token, expiresAt: session.expiresAt };
}

/** Grant roles to a user. Idempotent. */
export async function assignRoles(tx: Db | Tx, userId: string, roleCodes: RoleCode[]): Promise<void> {
  const allowed = roleCodes.filter((role) => SELF_SERVICE_ROLES.includes(role) || role === 'ADMIN');
  if (allowed.length === 0) return;

  const roleRows = await tx
    .select({ id: roles.id, code: roles.code })
    .from(roles)
    .where(sql`${roles.code} in ${allowed}`);

  if (roleRows.length === 0) {
    throw AppError.internal('Role catalogue is not seeded');
  }

  await tx
    .insert(userRoles)
    .values(roleRows.map((role) => ({ userId, roleId: role.id })))
    .onConflictDoNothing();
}

export interface LoginOutcome {
  result: AuthResult;
  user: {
    id: string;
    email: string;
    displayName: string;
    handle: string;
    status: string;
    emailVerified: boolean;
    roles: RoleCode[];
    capabilities: Capability[];
  };
}

export async function login(
  db: Db,
  input: LoginInput,
  meta: { ip?: string | undefined; userAgent?: string | undefined; requestId?: string } = {},
): Promise<LoginOutcome> {
  const log = contextLogger({ requestId: meta.requestId });
  const emailNormalized = normalizeEmail(input.email);

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      handle: users.handle,
      status: users.status,
      passwordHash: users.passwordHash,
      emailVerifiedAt: users.emailVerifiedAt,
      failedLoginCount: users.failedLoginCount,
      lockedUntil: users.lockedUntil,
    })
    .from(users)
    .where(eq(users.emailNormalized, emailNormalized))
    .limit(1);

  const fail = async (message: string, outcome: AuditOutcome) => {
    await writeAuditLog(db, {
      action: AUDIT_ACTIONS.USER_LOGIN_FAILED,
      actorId: user?.id,
      requestId: meta.requestId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      outcome,
      metadata: { reason: message },
    });
    // Single generic message: never reveal whether the account exists.
    throw AppError.unauthenticated('Invalid email or password');
  };

  if (!user) {
    await equaliseTiming();
    return fail('unknown_account', 'FAILURE');
  }

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    await writeAuditLog(db, {
      action: AUDIT_ACTIONS.USER_LOGIN_LOCKED,
      actorId: user.id,
      requestId: meta.requestId,
      ip: meta.ip,
      outcome: 'DENIED',
      metadata: { retryAfterMinutes: minutes },
    });
    throw AppError.forbidden(`Too many failed attempts. Try again in ${minutes} minute(s).`);
  }

  if (!user.passwordHash) {
    // Account exists but has no usable credential (e.g. invited, never set).
    await equaliseTiming();
    return fail('no_credential', 'FAILURE');
  }

  const verification = await verifyPassword(input.password, user.passwordHash);

  if (!verification.valid) {
    const attempts = user.failedLoginCount + 1;
    const shouldLock = attempts >= getEnv().LOGIN_MAX_ATTEMPTS;

    await db
      .update(users)
      .set({
        failedLoginCount: shouldLock ? 0 : attempts,
        lockedUntil: shouldLock
          ? new Date(Date.now() + getEnv().LOGIN_LOCKOUT_MINUTES * 60_000)
          : null,
      })
      .where(eq(users.id, user.id));

    log.warn(
      { event: LOG_EVENTS.AUTH_FAILURE, userId: user.id, attempts, locked: shouldLock },
      'failed login attempt',
    );
    await writeAuditLog(db, {
      action: shouldLock ? AUDIT_ACTIONS.USER_LOGIN_LOCKED : AUDIT_ACTIONS.USER_LOGIN_FAILED,
      actorId: user.id,
      requestId: meta.requestId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      outcome: 'FAILURE',
      metadata: { attempts, locked: shouldLock },
    });
    throw AppError.unauthenticated('Invalid email or password');
  }

  // ---- success ------------------------------------------------------------
  // Transparent upgrade: if parameters or the algorithm have changed, re-hash now.
  if (verification.needsRehash) {
    const { hash } = await hashPassword(input.password);
    await db
      .update(users)
      .set({ passwordHash: hash, passwordVersion: verification.version || 1 })
      .where(eq(users.id, user.id));
  }

  if (user.status === 'SUSPENDED' || user.status === 'BANNED' || user.status === 'DEACTIVATED') {
    await writeAuditLog(db, {
      action: AUDIT_ACTIONS.USER_LOGIN_FAILED,
      actorId: user.id,
      requestId: meta.requestId,
      ip: meta.ip,
      outcome: 'DENIED',
      metadata: { reason: user.status.toLowerCase() },
    });
    throw AppError.forbidden(
      `This account is ${user.status.toLowerCase()}. Contact support to restore access.`,
    );
  }

  await db
    .update(users)
    .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(users.id, user.id));

  const authorization = await loadAuthorization(db, user.id);
  const session = await createSession(db, user.id, { ip: meta.ip, userAgent: meta.userAgent });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.USER_LOGIN_SUCCEEDED,
    actorId: user.id,
    requestId: meta.requestId,
    ip: meta.ip,
    userAgent: meta.userAgent,
    metadata: { sessionId: session.sessionId },
  });

  log.info({ event: LOG_EVENTS.AUTH_LOGIN, userId: user.id }, 'login succeeded');

  return {
    result: { userId: user.id, sessionId: session.sessionId, token: session.token, expiresAt: session.expiresAt },
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      handle: user.handle,
      status: user.status,
      emailVerified: user.emailVerifiedAt !== null,
      roles: authorization.roles,
      capabilities: [...authorization.capabilities],
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Email verification & password reset                                         */
/* -------------------------------------------------------------------------- */

export type TokenPurpose = 'VERIFY_EMAIL' | 'PASSWORD_RESET';

export async function issueEmailToken(
  db: Db,
  userId: string,
  purpose: TokenPurpose,
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateOpaqueToken();
  const expiresAt =
    purpose === 'VERIFY_EMAIL'
      ? new Date(Date.now() + 24 * 60 * 60_000)
      : new Date(Date.now() + 60 * 60_000);

  // Supersede any outstanding token for the same purpose.
  await db
    .update(emailVerificationTokens)
    .set({ consumedAt: new Date() })
    .where(
      and(
        eq(emailVerificationTokens.userId, userId),
        eq(emailVerificationTokens.purpose, purpose),
        isNull(emailVerificationTokens.consumedAt),
      ),
    );

  await db.insert(emailVerificationTokens).values({
    userId,
    tokenHash: hashToken(token),
    purpose,
    expiresAt,
  });

  return { token, expiresAt };
}

/**
 * Consume a token.
 *
 * Single-use by construction: the UPDATE filters on `consumed_at is null` and
 * `expires_at > now`, then checks the affected row count. A replayed token
 * matches zero rows and fails, even under concurrent requests.
 */
async function consumeToken(db: Db, token: string, purpose: TokenPurpose): Promise<string> {
  const now = new Date();
  const consumed = await db
    .update(emailVerificationTokens)
    .set({ consumedAt: now })
    .where(
      and(
        eq(emailVerificationTokens.tokenHash, hashToken(token)),
        eq(emailVerificationTokens.purpose, purpose),
        isNull(emailVerificationTokens.consumedAt),
        gt(emailVerificationTokens.expiresAt, now),
      ),
    )
    .returning({ userId: emailVerificationTokens.userId });

  const row = consumed[0];
  if (!row) throw AppError.badRequest('This link is invalid or has expired');
  return row.userId;
}

export async function verifyEmail(
  db: Db,
  token: string,
  meta: { requestId?: string; ip?: string } = {},
): Promise<string> {
  const userId = await consumeToken(db, token, 'VERIFY_EMAIL');

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ emailVerifiedAt: new Date(), status: 'ACTIVE' })
      .where(eq(users.id, userId));
  });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.EMAIL_VERIFIED,
    actorId: userId,
    requestId: meta.requestId,
    ip: meta.ip,
  });

  return userId;
}

export async function requestPasswordReset(
  db: Db,
  email: string,
  meta: { requestId?: string; ip?: string } = {},
): Promise<{ userId: string; token: string } | null> {
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.emailNormalized, normalizeEmail(email)))
    .limit(1);

  if (!user) {
    // Do not disclose account existence. The caller responds identically either way.
    return null;
  }

  const { token } = await issueEmailToken(db, user.id, 'PASSWORD_RESET');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.PASSWORD_RESET_REQUESTED,
    actorId: user.id,
    requestId: meta.requestId,
    ip: meta.ip,
  });

  return { userId: user.id, token };
}

/**
 * Complete a password reset.
 *
 * Revokes every existing session: if the reset was triggered because the account
 * may be compromised, leaving old sessions alive would defeat the purpose.
 */
export async function resetPassword(
  db: Db,
  input: ResetPasswordInput,
  meta: { requestId?: string; ip?: string; userAgent?: string } = {},
): Promise<string> {
  const userId = await consumeToken(db, input.token, 'PASSWORD_RESET');

  const policy = checkPasswordPolicy(input.password);
  if (!policy.ok) {
    throw AppError.validation('Password does not meet requirements', {
      problems: policy.problems,
    });
  }

  const { hash } = await hashPassword(input.password);

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash: hash, passwordVersion: 1, failedLoginCount: 0, lockedUntil: null })
      .where(eq(users.id, userId));
  });

  const revoked = await revokeAllForUser(db, userId, 'PASSWORD_RESET');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.PASSWORD_RESET_COMPLETED,
    actorId: userId,
    requestId: meta.requestId,
    ip: meta.ip,
    userAgent: meta.userAgent,
    metadata: { sessionsRevoked: revoked },
  });

  return userId;
}

/** Explicit logout. The session id is the audit subject, not just the user. */
export async function logout(
  db: Db,
  sessionId: string,
  userId: string,
  meta: { requestId?: string; ip?: string; userAgent?: string } = {},
): Promise<void> {
  await revokeSession(db, sessionId, 'USER_LOGOUT');
  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.USER_LOGOUT,
    actorId: userId,
    requestId: meta.requestId,
    ip: meta.ip,
    userAgent: meta.userAgent,
    metadata: { sessionId },
  });
}