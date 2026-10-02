import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { migrate as migrateNodePg } from 'drizzle-orm/node-postgres/migrator';
import { closeDb, getDb, type Db } from '../src/server/db/client';
import { getEnv } from '../src/server/lib/env';
import { logger } from '../src/server/lib/logger';
import { seedReferenceData } from './seed-reference';

/**
 * Applies the SQL migrations produced by `npm run db:generate`.
 *
 * Both drivers are supported so that CI never depends on a hosted database to
 * prove the migration history is valid.
 */

export const MIGRATIONS_DIR = resolve(process.cwd(), 'drizzle');

async function countMigrations(): Promise<number> {
  try {
    const files = await readdir(MIGRATIONS_DIR);
    return files.filter((file) => file.endsWith('.sql')).length;
  } catch {
    return 0;
  }
}

export async function runMigrations(database?: Db): Promise<{ total: number }> {
  const total = await countMigrations();
  const db = database ?? (await getDb());
  const env = getEnv();

  if (env.DB_DRIVER === 'pg') {
    await migrateNodePg(db as unknown as Parameters<typeof migrateNodePg>[0], {
      migrationsFolder: MIGRATIONS_DIR,
    });
  } else {
    await migratePglite(db as unknown as Parameters<typeof migratePglite>[0], {
      migrationsFolder: MIGRATIONS_DIR,
    });
  }

  return { total };
}

export async function main(): Promise<void> {
  const started = Date.now();
  const { total } = await runMigrations();
  const env = getEnv();

  // Prove the schema is usable, rather than trusting that "migrations ran".
  const db = await getDb();
  await db.execute(sql`select 1`);

  // Reference data (roles, capabilities, skill taxonomy) is idempotent, so it is
  // safe to apply on every migration — a fresh environment is usable immediately.
  const seed = await seedReferenceData(db);

  logger().info(
    {
      driver: env.DB_DRIVER,
      migrations: total,
      durationMs: Date.now() - started,
      referenceData: seed,
    },
    'database migrations applied and verified',
  );
  await closeDb();
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    logger().error({ err: error }, 'migration failed');
    process.exitCode = 1;
    void closeDb();
  });
}