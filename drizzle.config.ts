import type { Config } from 'drizzle-kit';

/**
 * drizzle-kit is only used for SQL *generation* (offline).
 * Applying migrations to a running database happens in `scripts/migrate.ts`,
 * which supports both the embedded Postgres (PGlite) and real Postgres drivers.
 */
export default {
  schema: './src/server/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  strict: true,
  verbose: true,
} satisfies Config;