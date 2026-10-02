import { afterAll, beforeEach } from 'vitest';
import { closeDb, getDb } from '../../src/server/db/client';
import { runMigrations } from '../../scripts/migrate';
import { resetEnvForTests } from '../../src/server/lib/env';
import { resetLoggerForTests } from '../../src/server/lib/logger';
import { resetMemoryRateLimits } from '../../src/server/http/rate-limit';

/**
 * Server-side test bootstrap.
 *
 * Tests run against a REAL embedded Postgres (PGlite), never a mock. Each test
 * file gets its own isolated database directory so files cannot interfere and a
 * failing test cannot leave state that hides a real bug.
 *
 * Migrations are applied once per file against the generated SQL — which means
 * the test suite also proves the migration history applies cleanly from zero.
 */

/**
 * `process.env` is typed read-only by Next's ambient types; the test harness must
 * set variables before the app reads them, so this indirection is deliberate.
 */
const env = process.env as unknown as Record<string, string | undefined>;

env.NODE_ENV = 'test';
env.DB_DRIVER = 'pglite';
env.LOG_LEVEL = env.LOG_LEVEL ?? 'silent';
env.AI_PROVIDER = env.AI_PROVIDER ?? 'heuristic';
env.AUTH_SECRET = env.AUTH_SECRET ?? 'test-secret-value-at-least-32-characters-long';
env.AUTH_PEPPER = env.AUTH_PEPPER ?? 'test-pepper-value-at-least-32-characters-long';
env.MAIL_DRIVER = 'console';
env.RATE_LIMIT_DRIVER = 'memory';

const fileId = `${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
env.PGLITE_DATA_DIR = `.data/test/${fileId}`;

resetEnvForTests();
resetLoggerForTests();

beforeEach(() => {
  // Rate-limit buckets are process-global; clearing them keeps one test's request
  // count from tripping the next test's quota.
  resetMemoryRateLimits();
});

afterAll(async () => {
  await closeDb();
  const { rm } = await import('node:fs/promises');
  await rm(process.env.PGLITE_DATA_DIR ?? '', { recursive: true, force: true });
});

let migrated = false;

/** Idempotent per-file migration application. */
export function ensureSchema(): Promise<void> {
  if (migrated) return Promise.resolve();
  migrated = true;
  return getDb()
    .then(runMigrations)
    .then(() => undefined);
}

export { getDb };