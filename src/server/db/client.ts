import { mkdir } from 'node:fs/promises';
import { drizzle as drizzleNodePg } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { PGlite as PGliteClient } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import * as schema from './schema';
import { getEnv } from '../lib/env';
import { logger, LOG_EVENTS } from '../lib/logger';

/**
 * Database access.
 *
 * Two drivers, ONE schema, ONE query surface:
 *   - `pglite` : embedded Postgres (WASM). Real Postgres semantics — enums,
 *                jsonb, arrays, GIN, window functions — with no external service.
 *                Used for local development, CI and integration tests.
 *   - `pg`     : node-postgres against a real server. Production.
 *
 * Because the SQL is identical, passing the test suite against PGlite genuinely
 * validates production queries instead of mocking them away.
 *
 * Type note: both drivers are exposed as the single `Db` type. A union of the two
 * would make every method call ambiguous to TypeScript (drizzle's method
 * signatures do not merge across unions), which pushes `any` into the codebase.
 * One type + one cast at the construction boundary is strictly safer.
 */

export type Db = NodePgDatabase<typeof schema>;

/** Transaction handle: accepts the same queries as the root client. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

type GlobalWithDb = typeof globalThis & {
  __investioDb?: Promise<Db>;
  __investioPglite?: PGliteClient;
};

const globalRef = globalThis as GlobalWithDb;

async function createDatabase(): Promise<Db> {
  const env = getEnv();

  if (env.DB_DRIVER === 'pg') {
    if (!env.DATABASE_URL) {
      throw new Error('DATABASE_URL is required when DB_DRIVER=pg');
    }
    // Lazy import keeps `pg` out of the PGlite path entirely.
    const { Pool } = await import('pg');
    const pool = new Pool({
      connectionString: env.DIRECT_URL ?? env.DATABASE_URL,
      max: env.NODE_ENV === 'production' ? 20 : 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ssl:
        env.NODE_ENV === 'production' && !env.DATABASE_URL.includes('localhost')
          ? { rejectUnauthorized: false }
          : undefined,
    });
    pool.on('error', (error) => {
      logger().error({ err: error, event: LOG_EVENTS.DB_ERROR }, 'idle client error');
    });
    logger().info({ driver: 'pg' }, 'database client created');
    return drizzleNodePg(pool, { schema, casing: 'snake_case' });
  }

  const { PGlite } = await import('@electric-sql/pglite');
  // PGlite expects the data directory to exist (it does not create parents).
  await mkdir(env.PGLITE_DATA_DIR, { recursive: true });
  globalRef.__investioPglite ??= new PGlite(env.PGLITE_DATA_DIR);
  const client = globalRef.__investioPglite;
  logger().info({ driver: 'pglite', dataDir: env.PGLITE_DATA_DIR }, 'database client created');
  return drizzlePglite(client, { schema, casing: 'snake_case' }) as unknown as Db;
}

/**
 * Memoised connection. The Next.js dev server reloads modules constantly; without
 * memoisation each reload would open a new pool and leak connections.
 */
export function getDb(): Promise<Db> {
  globalRef.__investioDb ??= createDatabase();
  return globalRef.__investioDb;
}

/** Convenience for `await getDb()` in request handlers. */
export async function db(): Promise<Db> {
  return getDb();
}

/**
 * Run `fn` inside a transaction, rolling back on any thrown error.
 *
 * This is the only supported way to write multi-statement invariants (e.g.
 * approving a contribution and incrementing the campaign total).
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>, client?: Db): Promise<T> {
  const database = client ?? (await getDb());
  // Drizzle's transaction callback is sync-over-async; awaiting it is correct.
  const result = await database.transaction(async (tx) => fn(tx));
  return result;
}

/** Test helper: drop the memoised connection. */
export async function closeDb(): Promise<void> {
  const existing = globalRef.__investioDb;
  globalRef.__investioDb = undefined;
  if (!existing) return;
  try {
    const maybePool = (existing as unknown as { $client?: unknown }).$client;
    if (maybePool && typeof (maybePool as { end?: () => void }).end === 'function') {
      await (maybePool as { end: () => Promise<void> }).end();
    }
  } catch {
    // best effort
  }
  await globalRef.__investioPglite?.close();
  globalRef.__investioPglite = undefined;
}

export { schema };