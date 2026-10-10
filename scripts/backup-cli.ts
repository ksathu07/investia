import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { closeDb, getDb } from '../src/server/db/client';
import { logger } from '../src/server/lib/logger';
import {
  createBackup,
  planRestore,
  restoreBackup,
  verifyBackup,
  type Backup,
} from './backup';

/**
 * `npm run db:backup -- [path]` / `npm run db:restore -- <path> [--force]`
 *
 * Separate from `backup.ts` so the logic is testable without touching a process argv or the
 * filesystem. Both scripts fail loudly and non-zero: a backup that reports success without
 * writing a file is worse than one that crashes.
 */

function requirePath(argv: string[], flag: string): string | null {
  const index = argv.indexOf(flag);
  if (index === -1 || index + 1 >= argv.length) return null;
  return argv[index + 1]!;
}

async function backup(): Promise<void> {
  const db = await getDb();
  const result = await createBackup(db);
  const target = resolve(requirePath(process.argv, '--out') ?? 'backups/investio-backup.json');

  mkdirSync(dirname(target), { recursive: true });
  // Mode 0600 rather than the default 0644. The file contains password hashes, and the
  // protection against that is the file's permissions and where it is stored — not
  // pretending the data is not there.
  writeFileSync(target, JSON.stringify(result), { encoding: 'utf8', mode: 0o600 });

  logger().info(
    {
      path: target,
      tables: result.data.length,
      rows: result.manifest.totalRows,
      excluded: result.manifest.excluded.map((e) => e.table),
      // Said out loud, because a backup file that quietly contains credential material is
      // the artefact most likely to be copied somewhere and least likely to be re-read.
      containsCredentialMaterial: result.manifest.containsCredentialMaterial,
    },
    'backup written',
  );
}

async function restore(): Promise<void> {
  const source = requirePath(process.argv, '--from');
  if (!source) {
    throw new Error('Usage: db:restore --from <path> [--force]');
  }

  const parsed = JSON.parse(readFileSync(source, 'utf8')) as Backup;

  // Verified before anything else, and again inside restoreBackup. The first check exists
  // so the operator hears about corruption before a connection is opened, not after.
  const problems = verifyBackup(parsed);
  if (problems.length > 0) {
    for (const problem of problems) {
      logger().error({ table: problem.table, problem: problem.problem }, 'backup is not intact');
    }
    throw new Error(`Refusing to restore: ${problems.length} problem(s) in ${source}`);
  }

  const db = await getDb();
  const plan = await planRestore(db, parsed);
  logger().info(
    {
      source,
      createdAt: parsed.manifest.createdAt,
      rows: plan.totalIncoming,
      targetEmpty: plan.targetIsEmpty,
      willSkip: plan.tablesToSkip,
    },
    'restore plan',
  );

  const result = await restoreBackup(db, parsed, {
    force: process.argv.includes('--force'),
  });

  logger().info(
    {
      written: result.totalWritten,
      alreadyPresent: result.totalAlreadyPresent,
      tables: result.written.length,
      skipped: result.skipped,
    },
    // "Wrote 0 rows" during an incident is ambiguous: it means either that nothing was
    // missing or that everything failed. The two counts together say which.
    result.totalWritten === 0 && result.totalAlreadyPresent > 0
      ? 'restore complete; the target already matched the backup'
      : 'restore complete',
  );
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  const command = process.argv[2];
  const run = command === 'restore' ? restore : backup;

  run()
    .then(() => closeDb())
    .catch((error: unknown) => {
      logger().error({ err: error }, 'backup/restore failed');
      process.exitCode = 1;
      void closeDb();
    });
}

export { backup, restore };
export { join };