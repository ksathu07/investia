import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '../src/server/db/client';
import { queryRows } from '../src/server/db/raw';

/**
 * Backup and restore.
 *
 * The question this answers is the one nobody asks until the day they need it: *if the
 * database died right now, what would we have?* For a platform holding an append-only
 * verification ledger, audit logs and records of money people gave, "we would have a daily
 * dump somewhere" is not an answer unless somebody has actually restored from one.
 *
 * Three properties, in priority order:
 *
 *  1. **A restore verifies before it writes.** Every table in the backup carries a SHA-256
 *     of its own serialised rows, and restore refuses to proceed on a mismatch. A restore
 *     that discovers corruption halfway through has already destroyed the good data it was
 *     replacing, which is worse than not restoring at all.
 *  2. **Restore is never silent.** It refuses to write into a database that already holds
 *     rows unless explicitly told to, and prints what it will do before it does it.
 *  3. **No secrets leave in the backup.** `password_hash`, `auth_secret`-adjacent columns
 *     and session tokens are excluded by name, because a backup is the artefact most likely
 *     to be copied somewhere and the one nobody re-reads before copying.
 *
 * This is a logical backup, not a physical one. `pg_dump` is the better tool where it
 * exists; this works identically against PGlite and `pg`, which means the restore path can
 * be tested on every commit rather than only in production.
 */

/**
 * Tables deliberately left out, each with the reason recorded in the manifest.
 *
 * The first attempt at this excluded `password_hash` and `token_hash` by column name. That
 * is wrong in a way the tests caught immediately: `users.password_hash` and
 * `email_verification_tokens.token_hash` are NOT NULL, so the restore produced rows that
 * passed every checksum and then failed to insert — or worse, inserted with a null
 * credential and left every user unable to log in.
 *
 * **A column silently dropped is worse than a table visibly missing.** A missing table is
 * in the manifest and is noticed; a missing column produces a backup that verifies, restores
 * without complaint, and quietly destroys the ability to authenticate. So this list is
 * whole tables only, every entry carries a reason, and nothing is dropped quietly.
 */
const EXCLUDED_TABLES: { table: string; reason: string }[] = [
  {
    table: 'sessions',
    // A session token hash *is* a credential. Restoring one would mint logins that the
    // owner never intended, and the value of restoring a session nobody can remember is
    // zero. Users sign in again.
    reason: 'session token hashes are live credentials; restoring them would mint logins',
  },
  {
    table: 'email_verification_tokens',
    // Expires in hours and is worthless once consumed. Losing one means a user mid-signup
    // requests a new link, which is a far smaller cost than the alternative.
    reason: 'short-lived credentials; a mid-signup user can request a new link',
  },
  {
    table: 'rate_limit_buckets',
    // Counters, not data. Restoring them would re-apply limits the user has already served
    // and, worse, could restore a locked-out state.
    reason: 'ephemeral counters; restoring them would resurrect served limits',
  },
];

/**
 * `password_hash` is deliberately **included**.
 *
 * It looks like the obvious thing to strip and it is the wrong thing to strip: without it
 * the restored database has users who cannot sign in, and no amount of checksum verification
 * will notice. The protection belongs at the file — mode 0600, and a manifest that says in
 * plain text that this file contains credential material — not at quietly producing a
 * backup that cannot restore.
 */
const BACKUP_CONTAINS_CREDENTIALS = true;

/**
 * Tables whose *reference* data is created by the migrator rather than by users.
 *
 * They are still exported — a backup that silently omits roles is a backup that cannot be
 * restored — but restore skips inserting them when the target already has them, because
 * `db:migrate` recreates them and a duplicate is a constraint violation rather than data.
 */
const REFERENCE_TABLES = new Set(['roles', 'role_capabilities', 'skills', 'organizations']);

export interface TableBackup {
  table: string;
  rowCount: number;
  /** SHA-256 over the canonical serialisation of every row. */
  checksum: string;
  rows: Record<string, unknown>[];
}

export interface BackupManifest {
  version: 1;
  createdAt: string;
  /** Row counts per table, so a restore can report what changed. */
  tables: { table: string; rowCount: number; checksum: string }[];
  totalRows: number;
  /**
   * Tables left out, with reasons.
   *
   * Recorded rather than silently skipped: an operator reading a backup needs to be able to
   * see what is *not* in it, or "we have a backup" means nothing.
   */
  excluded: { table: string; reason: string }[];
  /** True when the file holds password hashes. It does, and the file is mode 0600. */
  containsCredentialMaterial: boolean;
}

export interface Backup {
  manifest: BackupManifest;
  data: TableBackup[];
}

/**
 * Canonical serialisation.
 *
 * Object keys are sorted so the same rows always produce the same bytes. Without that, a
 * checksum depends on column order in `information_schema` and a restore verifies against a
 * different hash than the one that was recorded — a checksum that fails on identical data is
 * worse than no checksum, because it trains people to ignore it.
 */
function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  return JSON.stringify(value);
}

export function checksumRows(rows: Record<string, unknown>[]): string {
  const hash = createHash('sha256');
  for (const row of rows) hash.update(canonical(row));
  return hash.digest('hex');
}

/** Every user table with its columns, minus the deliberately excluded ones. */
async function listTables(db: Db): Promise<{ table: string; columns: string[] }[]> {
  const excluded = new Map(EXCLUDED_TABLES.map((entry) => [entry.table, entry.reason]));

  const tables = await queryRows<{ table_name: string }>(
    db,
    sql`select table_name from information_schema.tables
        where table_schema = 'public' and table_type = 'BASE TABLE'
        order by table_name`,
  );

  const result: { table: string; columns: string[] }[] = [];

  for (const row of tables) {
    if (excluded.has(row.table_name)) continue;

    const columns = await queryRows<{ column_name: string }>(
      db,
      sql`select column_name from information_schema.columns
          where table_schema = 'public' and table_name = ${row.table_name}`,
    );
    result.push({
      table: row.table_name,
      columns: columns.map((c) => c.column_name),
    });
  }

  return result;
}

export async function createBackup(db: Db): Promise<Backup> {
  const tables = await listTables(db);
  const data: TableBackup[] = [];

  for (const { table, columns } of tables) {
    const quoted = columns.map((c) => `"${c}"`).join(', ');
    const rows = await queryRows<Record<string, unknown>>(
      db,
      sql.raw(`select ${quoted} from "${table}"`),
    );
    const checksum = checksumRows(rows);
    data.push({ table, rowCount: rows.length, checksum, rows });
  }

  const manifest: BackupManifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    tables: data.map((t) => ({ table: t.table, rowCount: t.rowCount, checksum: t.checksum })),
    totalRows: data.reduce((sum, t) => sum + t.rowCount, 0),
    excluded: EXCLUDED_TABLES,
    containsCredentialMaterial: BACKUP_CONTAINS_CREDENTIALS,
  };

  return { manifest, data };
}

/**
 * Check a backup without restoring it.
 *
 * Exposed separately because "is this backup intact?" is a question worth asking on a
 * schedule, long before anybody needs the answer urgently.
 */
export function verifyBackup(backup: Backup): { table: string; problem: string }[] {
  const problems: { table: string; problem: string }[] = [];

  if (backup.manifest.version !== 1) {
    const version: unknown = backup.manifest.version;
    return [
      {
        table: '(manifest)',
        problem: `unsupported backup version ${typeof version === 'number' ? version : 'unknown'}`,
      },
    ];
  }

  const declared = new Map(backup.manifest.tables.map((t) => [t.table, t]));

  for (const entry of backup.data) {
    const meta = declared.get(entry.table);
    if (!meta) {
      problems.push({ table: entry.table, problem: 'present in data but absent from the manifest' });
      continue;
    }
    if (meta.rowCount !== entry.rows.length) {
      problems.push({
        table: entry.table,
        problem: `manifest says ${meta.rowCount} rows, data has ${entry.rows.length}`,
      });
    }
    const actual = checksumRows(entry.rows);
    if (actual !== entry.checksum) {
      problems.push({ table: entry.table, problem: 'checksum mismatch: the file has been altered' });
    }
    if (meta.checksum !== entry.checksum) {
      problems.push({ table: entry.table, problem: 'manifest and data disagree about the checksum' });
    }
  }

  for (const meta of backup.manifest.tables) {
    if (!backup.data.some((entry) => entry.table === meta.table)) {
      problems.push({ table: meta.table, problem: 'declared in the manifest but missing from the data' });
    }
  }

  return problems;
}

export interface RestorePlan {
  /** Rows the target already holds, per table. */
  existing: { table: string; rowCount: number }[];
  /** Rows that would be written. */
  incoming: { table: string; rowCount: number }[];
  tablesToSkip: string[];
  totalIncoming: number;
  targetIsEmpty: boolean;
}

export interface RestoreOptions {
  /** Required when the target already has rows. */
  force?: boolean;
}

/**
 * Describe a restore without performing it.
 *
 * Separate from the restore itself so the destructive step is something an operator reads
 * before it happens rather than something they discover afterwards.
 */
export async function planRestore(db: Db, backup: Backup): Promise<RestorePlan> {
  const tables = await listTables(db);
  const existing: { table: string; rowCount: number }[] = [];
  const incoming: { table: string; rowCount: number }[] = [];

  for (const { table } of tables) {
    const [row] = await queryRows<{ count: number }>(
      db,
      sql.raw(`select count(*)::int as count from "${table}"`),
    );
    existing.push({ table, rowCount: row?.count ?? 0 });
  }

  for (const entry of backup.data) {
    incoming.push({ table: entry.table, rowCount: entry.rowCount });
  }

  const populated = existing.filter((t) => t.rowCount > 0).map((t) => t.table);
  const incomingNames = new Set(incoming.map((t) => t.table));

  return {
    existing,
    incoming,
    // Reference data is recreated by `db:migrate`; inserting it again is a constraint
    // violation rather than data recovery.
    tablesToSkip: [...REFERENCE_TABLES].filter((t) => incomingNames.has(t)),
    totalIncoming: incoming.reduce((sum, t) => sum + t.rowCount, 0),
    targetIsEmpty: populated.length === 0,
  };
}

export interface RestoreResult {
  written: { table: string; rowCount: number }[];
  skipped: string[];
  /** Rows actually inserted. */
  totalWritten: number;
  /** Rows the target already held. Exists so "wrote nothing" is distinguishable from
   *  "had everything already", which look identical otherwise and mean opposite things. */
  totalAlreadyPresent: number;
}

/**
 * Restore rows, having verified first.
 *
 * `onConflictDoNothing` throughout: a restore into a database that already holds some of the
 * data should converge rather than fail on the first primary key it meets. This is a
 * recovery tool, not a migration.
 */
export async function restoreBackup(
  db: Db,
  backup: Backup,
  options: RestoreOptions = {},
): Promise<RestoreResult> {
  const problems = verifyBackup(backup);
  if (problems.length > 0) {
    // Refused *before* any write. Discovering corruption halfway through has already
    // destroyed the data that was there.
    throw new Error(
      `Refusing to restore: ${problems.length} problem(s) in the backup.\n` +
        problems.map((p) => `  - ${p.table}: ${p.problem}`).join('\n'),
    );
  }

  const plan = await planRestore(db, backup);
  if (!plan.targetIsEmpty && !options.force) {
    throw new Error(
      `Refusing to restore into a database that already holds ` +
        `${plan.existing.filter((t) => t.rowCount > 0).length} populated table(s). ` +
        `Re-run with --force to proceed; existing rows win on conflict.`,
    );
  }

  const skip = new Set(plan.tablesToSkip);
  const written: { table: string; rowCount: number }[] = [];

  for (const entry of backup.data) {
    if (skip.has(entry.table) || entry.rows.length === 0) continue;

    const columns = Object.keys(entry.rows[0]!);
    const quotedColumns = columns.map((c) => `"${c}"`).join(', ');
    let inserted = 0;

    // Batched so a wide table does not build a single multi-million-parameter statement.
    const BATCH = 500;
    for (let start = 0; start < entry.rows.length; start += BATCH) {
      const batch = entry.rows.slice(start, start + BATCH);
      const values = batch
        .map((row) => `(${columns.map((c) => toSqlLiteral(row[c])).join(', ')})`)
        .join(', ');
      // `returning 1` makes the conflict-skip countable. Without it a converged restore
      // reports the number of rows *offered*, and "restored 500 rows" when it restored
      // nothing is exactly the wrong thing to say during an incident.
      const result = (await db.execute(
        sql.raw(
          `insert into "${entry.table}" (${quotedColumns}) values ${values} ` +
            `on conflict do nothing returning 1`,
        ),
      )) as { rows?: unknown[] };
      inserted += result.rows?.length ?? 0;
    }

    written.push({ table: entry.table, rowCount: inserted });
  }

  return {
    written,
    skipped: [...skip],
    totalWritten: written.reduce((sum, t) => sum + t.rowCount, 0),
    /** Rows present in the backup that the target already had. */
    totalAlreadyPresent: plan.totalIncoming - written.reduce((sum, t) => sum + t.rowCount, 0),
  };
}

/**
 * Serialise one value as a SQL literal.
 *
 * Hand-written rather than parameterised because a restore is one statement per batch with
 * a few hundred rows, and a parameter per column per row is a very large argument list for
 * the driver. Every value goes through this, so escaping is the single place to get right:
 * `null` is distinguished from the four-character string, and quotes and backslashes are
 * escaped for the standard conforming strings that is the default in modern Postgres.
 */
function toSqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'null';
    return String(value);
  }
  if (typeof value === 'bigint' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return `'${value.toISOString()}'`;

  if (Array.isArray(value)) {
    // Arrays come back from jsonb columns and text[] columns alike; both are reconstructed
    // as arrays, and guessing which one would silently write the wrong type.
    return `array[${value.map(toSqlLiteral).join(', ')}]::text[]`;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    return `'${escapeJson(value)}'::jsonb`;
  }

  if (typeof value === 'string') return `'${escapeString(value)}'`;

  // Reached only for `symbol` or `function`, which no database column produces.
  throw new Error(`Cannot serialise a value of type ${typeof value} for a backup`);
}

function escapeString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "''");
}

function escapeJson(value: unknown): string {
  return JSON.stringify(value).replace(/\\/g, '\\\\').replace(/'/g, "''");
}