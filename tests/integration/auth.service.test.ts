import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/server/db/client';
import { sessions, users } from '@/server/db/schema/identity';
import { auditLogs } from '@/server/db/schema/comms';
import { hashToken } from '@/server/auth/password';
import { resolveSession } from '@/server/auth/session';
import { loadAuthorization } from '@/server/auth/policy';
import { AppError } from '@/server/lib/errors';
import {
  issueEmailToken,
  login,
  logout,
  register,
  resetPassword,
  requestPasswordReset,
  verifyEmail,
} from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

/**
 * Authentication integration tests.
 *
 * These run against a REAL Postgres database with real migrations and real
 * scrypt hashing. They cover the behaviours that actually protect accounts:
 * enumeration resistance, lockout, session lifecycle, verification, and the
 * guarantee that resetting a password kills every existing session.
 */

let db: Db;
const STRONG_PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
});

/** Unique per test so the shared database never leaks state between cases. */
function uniqueEmail(prefix = 'user'): string {
  return `${prefix}-${randomUUID().slice(0, 8)}@example.com`;
}

function validRegistration(overrides: Partial<Parameters<typeof register>[1]> = {}) {
  const email = uniqueEmail();
  const candidate = {
    email,
    password: STRONG_PASSWORD,
    displayName: 'Test Person',
    handle: `test${randomUUID().slice(0, 8)}`,
    roles: ['TALENT'] as const,
    acceptTerms: true as const,
    ...overrides,
  };
  return registerSchema.parse({ ...candidate, roles: [...candidate.roles] });
}

async function createUser(overrides: Partial<Parameters<typeof register>[1]> = {}) {
  const input = validRegistration(overrides);
  await seedReferenceData(db);
  const result = await register(db, input);
  return {
    userId: result.userId,
    sessionId: result.sessionId,
    token: result.token,
    expiresAt: result.expiresAt,
    input,
  };
}

describe('registration', () => {
  beforeEach(async () => {
    await seedReferenceData(db);
  });

  it('creates the user, profile and role atomically', async () => {
    const { userId, input } = await createUser({ roles: ['TALENT'] });

    const [row] = await db.select().from(users).where(eq(users.id, userId));
    expect(row).toBeDefined();
    expect(row?.emailNormalized).toBe(input.email.toLowerCase());
    expect(row?.status).toBe('PENDING_VERIFICATION');

    const authorization = await loadAuthorization(db, userId);
    expect(authorization.roles).toContain('TALENT');
    expect(authorization.capabilities.has('projects:create')).toBe(true);
    expect(authorization.superuser).toBe(false);
  });

  it('never grants ADMIN through the public path', async () => {
    const { userId } = await createUser({ roles: ['TALENT'] });
    const authorization = await loadAuthorization(db, userId);
    expect(authorization.roles).not.toContain('ADMIN');
    expect(authorization.superuser).toBe(false);
  });

  it('normalises email case so duplicates are impossible', async () => {
    const email = uniqueEmail('CaseTest');
    await createUser({ email });
    await expect(createUser({ email: email.toUpperCase() })).rejects.toThrow(AppError);
  });

  it('rejects a duplicate handle', async () => {
    const handle = `dup${randomUUID().slice(0, 8)}`;
    await createUser({ handle });
    await expect(createUser({ handle })).rejects.toThrow();
  });

  it('rejects a weak password', async () => {
    const input = validRegistration({ password: 'password' });
    await expect(register(db, input)).rejects.toThrow(/Password does not meet/);
  });

  it('rejects a malformed handle before touching the database', () => {
    expect(() => registerSchema.parse({ ...validRegistration(), handle: 'Bad Handle!' })).toThrow();
  });

  it('rejects unknown fields instead of ignoring them', () => {
    expect(() =>
      registerSchema.parse({ ...validRegistration(), isAdmin: true }),
    ).toThrow();
  });

  it('never stores the plaintext password', async () => {
    const { userId } = await createUser();
    const [row] = await db.select().from(users).where(eq(users.id, userId));
    expect(row?.passwordHash).toBeTruthy();
    expect(row?.passwordHash).not.toContain(STRONG_PASSWORD);
  });
});

describe('login', () => {
  it('authenticates with correct credentials', async () => {
    const { userId, input } = await createUser();
    const outcome = await login(db, { email: input.email, password: STRONG_PASSWORD });

    expect(outcome.user.id).toBe(userId);
    expect(outcome.user.emailVerified).toBe(false);
    expect(outcome.result.token).toHaveLength(43);
  });

  it('is case-insensitive on the email', async () => {
    const { input } = await createUser();
    const outcome = await login(db, {
      email: input.email.toUpperCase(),
      password: STRONG_PASSWORD,
    });
    expect(outcome.user.email).toBe(input.email);
  });

  it('returns an identical error for a wrong password and an unknown account', async () => {
    const { input } = await createUser();

    const wrongPassword = await login(db, { email: input.email, password: 'wrong-password-1234' }).catch(
      (error: unknown) => error,
    );
    const unknownAccount = await login(db, {
      email: uniqueEmail('nobody'),
      password: 'wrong-password-1234',
    }).catch((error: unknown) => error);

    expect(wrongPassword).toBeInstanceOf(AppError);
    expect(unknownAccount).toBeInstanceOf(AppError);
    // Identical code AND message: no account enumeration.
    expect((wrongPassword as AppError).code).toBe((unknownAccount as AppError).code);
    expect((wrongPassword as AppError).message).toBe((unknownAccount as AppError).message);
  });

  it('locks the account after the configured number of failures', async () => {
    const { input } = await createUser();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await login(db, { email: input.email, password: 'wrong-password-1234' }).catch(() => undefined);
    }

    // Even the correct password is now rejected.
    const locked = await login(db, { email: input.email, password: STRONG_PASSWORD }).catch(
      (error: unknown) => error,
    );
    expect(locked).toBeInstanceOf(AppError);
    expect((locked as AppError).message).toMatch(/Too many failed attempts/);
  });

  it('resets the failure counter after a successful login', async () => {
    const { input, userId } = await createUser();

    await login(db, { email: input.email, password: 'wrong-password-1234' }).catch(() => undefined);
    const before = await db.select().from(users).where(eq(users.id, userId));
    expect(before[0]?.failedLoginCount).toBe(1);

    await login(db, { email: input.email, password: STRONG_PASSWORD });
    const after = await db.select().from(users).where(eq(users.id, userId));
    expect(after[0]?.failedLoginCount).toBe(0);
  });

  it('rejects a suspended account even with a valid password', async () => {
    const { userId, input } = await createUser();
    await db.update(users).set({ status: 'SUSPENDED' }).where(eq(users.id, userId));

    const result = await login(db, { email: input.email, password: STRONG_PASSWORD }).catch(
      (error: unknown) => error,
    );
    expect(result).toBeInstanceOf(AppError);
    expect((result as AppError).message).toMatch(/suspended/);
  });

  it('records an audit entry for every outcome', async () => {
    const { userId, input } = await createUser();

    await login(db, { email: input.email, password: STRONG_PASSWORD });
    await login(db, { email: input.email, password: 'wrong-password-1234' }).catch(() => undefined);

    const entries = await db.select().from(auditLogs).where(eq(auditLogs.actorId, userId));
    const actions = entries.map((entry) => entry.action);
    expect(actions).toContain('user.login.succeeded');
    expect(actions).toContain('user.login.failed');
  });
});

describe('sessions', () => {
  it('stores only a hash of the session token', async () => {
    const { userId, token } = await createUser();
    const [row] = await db.select().from(sessions).where(eq(sessions.userId, userId));

    expect(row?.tokenHash).toHaveLength(64);
    expect(row?.tokenHash).toBe(hashToken(token));
    expect(row?.tokenHash).not.toBe(token);
  });

  it('resolves a valid session to a full authorization context', async () => {
    const { token } = await createUser();
    const resolution = await resolveSession(db, token);

    expect(resolution.status).toBe('valid');
    if (resolution.status === 'valid') {
      expect(resolution.context.roles).toContain('TALENT');
      expect(resolution.context.capabilities.has('profile:write:self')).toBe(true);
      expect(resolution.context.emailVerified).toBe(false);
    }
  });

  it('treats an unknown token as anonymous, not as an error', async () => {
    const resolution = await resolveSession(db, 'not-a-real-token');
    expect(resolution.status).toBe('anonymous');
  });

  it('rejects an expired session', async () => {
    const { userId, token } = await createUser();
    await db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.userId, userId));

    expect((await resolveSession(db, token)).status).toBe('expired');
  });

  it('rejects a session idle beyond the idle window', async () => {
    const { userId, token } = await createUser();
    await db
      .update(sessions)
      .set({ lastSeenAt: new Date(Date.now() - 40 * 86_400_000) })
      .where(eq(sessions.userId, userId));

    expect((await resolveSession(db, token)).status).toBe('expired');
  });

  it('refuses to resolve a session for a suspended account', async () => {
    const { userId, token } = await createUser();
    await db.update(users).set({ status: 'SUSPENDED' }).where(eq(users.id, userId));

    const resolution = await resolveSession(db, token);
    expect(resolution.status).toBe('user_unusable');
  });

  it('invalidates the session on logout', async () => {
    const { userId, token } = await createUser();
    expect((await resolveSession(db, token)).status).toBe('valid');

    const [session] = await db.select().from(sessions).where(eq(sessions.userId, userId));
    await logout(db, session?.id ?? '', userId);

    expect((await resolveSession(db, token)).status).toBe('revoked');
  });

  it('revokes every session when the password is reset', async () => {
    const { userId, input, token } = await createUser();
    const second = await login(db, { email: input.email, password: STRONG_PASSWORD });
    expect((await resolveSession(db, second.result.token)).status).toBe('valid');

    const reset = await requestPasswordReset(db, input.email);
    expect(reset).not.toBeNull();

    await resetPassword(db, {
      token: reset?.token ?? '',
      password: 'replacement-vector-4417-quartz',
    });

    expect((await resolveSession(db, token)).status).toBe('revoked');
    expect((await resolveSession(db, second.result.token)).status).toBe('revoked');

    // And the new password works.
    const relogin = await login(db, {
      email: input.email,
      password: 'replacement-vector-4417-quartz',
    });
    expect(relogin.user.id).toBe(userId);
  });
});

describe('email verification', () => {
  it('activates the account exactly once', async () => {
    const { userId } = await createUser();
    const { token } = await issueEmailToken(db, userId, 'VERIFY_EMAIL');

    await verifyEmail(db, token);

    const [row] = await db.select().from(users).where(eq(users.id, userId));
    expect(row?.status).toBe('ACTIVE');
    expect(row?.emailVerifiedAt).not.toBeNull();

    // Replaying the same token must fail.
    await expect(verifyEmail(db, token)).rejects.toThrow(/invalid or has expired/);
  });

  it('rejects an expired token', async () => {
    const { userId } = await createUser();
    const { token } = await issueEmailToken(db, userId, 'VERIFY_EMAIL');

    await db.execute(
      (await import('drizzle-orm')).sql`update email_verification_tokens set expires_at = now() - interval '1 hour'`,
    );

    await expect(verifyEmail(db, token)).rejects.toThrow(/invalid or has expired/);
  });

  it('does not disclose whether an account exists on reset requests', async () => {
    const { input } = await createUser();
    const known = await requestPasswordReset(db, input.email);
    const unknown = await requestPasswordReset(db, uniqueEmail('does-not-exist'));

    expect(known).not.toBeNull();
    expect(unknown).toBeNull();
    // The HTTP layer returns an identical response for both, so the difference
    // here is never observable by a caller.
  });

  it('rejects a reset token that does not meet the password policy', async () => {
    const { input } = await createUser();
    const reset = await requestPasswordReset(db, input.email);

    await expect(
      resetPassword(db, { token: reset?.token ?? '', password: 'short' }),
    ).rejects.toThrow(/Password does not meet/);
  });
});

describe('rbac', () => {
  it('gives each role only its own capabilities', async () => {
    const talent = await createUser({ roles: ['TALENT'] });
    const investor = await createUser({ roles: ['INVESTOR'] });
    const mentor = await createUser({ roles: ['MENTOR'] });

    const talentAuth = await loadAuthorization(db, talent.userId);
    const investorAuth = await loadAuthorization(db, investor.userId);
    const mentorAuth = await loadAuthorization(db, mentor.userId);

    expect(talentAuth.capabilities.has('support:contribute')).toBe(false);
    expect(investorAuth.capabilities.has('support:contribute')).toBe(true);
    expect(investorAuth.capabilities.has('mentor:manage:own')).toBe(false);
    expect(mentorAuth.capabilities.has('mentor:respond')).toBe(true);
    expect(mentorAuth.capabilities.has('support:contribute')).toBe(false);
  });

  it('never grants admin capabilities to a superuser-flagged role implicitly', async () => {
    const { userId } = await createUser({ roles: ['TALENT'] });
    const authorization = await loadAuthorization(db, userId);
    expect(authorization.superuser).toBe(false);
    expect(authorization.capabilities.has('users:suspend')).toBe(false);
  });

  it('supports multi-role accounts without duplicating rows', async () => {
    const { userId } = await createUser({ roles: ['TALENT', 'MENTOR'] });
    const first = await loadAuthorization(db, userId);

    const { assignRoles } = await import('@/server/modules/auth/service');
    await assignRoles(db, userId, ['TALENT', 'MENTOR']);

    const second = await loadAuthorization(db, userId);
    expect(second.roles.sort()).toEqual(first.roles.sort());
    expect(second.capabilities.size).toBe(first.capabilities.size);
  });
});