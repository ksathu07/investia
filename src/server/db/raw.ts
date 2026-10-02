import { sql, type SQL } from 'drizzle-orm';
import type { Db } from './client';

/**
 * Raw SQL helpers.
 *
 * Drizzle's `db.execute()` returns different shapes per driver (a `Results`
 * object with `.rows` on PGlite, a plain row array on node-postgres). Every
 * place that needs raw SQL — reporting aggregations, admin analytics, the
 * migration verifier — goes through these two helpers so driver differences are
 * handled exactly once.
 */

export function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === 'object' && 'rows' in result) {
    const rows = (result).rows;
    if (Array.isArray(rows)) return rows as T[];
  }
  return [];
}

/** Execute a raw statement and return its rows as a plain array. */
export async function queryRows<T>(db: Db, query: SQL): Promise<T[]> {
  return rowsOf<T>(await db.execute(query));
}

/** Execute a statement for its side effect only. */
export async function execute(db: Db, query: SQL): Promise<void> {
  await db.execute(query);
}

/** First row or `undefined` — the common shape for scalar lookups. */
export async function queryOne<T>(db: Db, query: SQL): Promise<T | undefined> {
  const rows = await queryRows<T>(db, query);
  return rows[0];
}

export { sql };
export type { SQL };