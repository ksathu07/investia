import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { updateProfile } from '@/server/modules/profile/service';
import { checksumRows, createBackup, planRestore, restoreBackup, verifyBackup } from '../../scripts/backup';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

let db: Db;
const PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
  await seedReferenceData(db);
});

async function makeUser(headline: string): Promise<string> {
  const result = await register(
    db,
    registerSchema.parse({
      email: `bak-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Backup ${randomUUID().slice(0, 4)}`,
      handle: `b${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  await updateProfile(db, result.userId, { headline });
  return result.userId;
}

const countOf = async (table: string): Promise<number> => {
  const rows = (await db.execute(sql.raw(`select count(*)::int as c from "${table}"`))) as {
    rows?: { c: number }[];
  };
  return rows.rows?.[0]?.c ?? 0;
};

describe('what a backup deliberately leaves out', () => {
  // My first attempt excluded `password_hash` and `token_hash` by column name. That is wrong
  // in a way worth recording: those columns are NOT NULL, so the restore produced rows that
  // passed every checksum and then failed to insert — or inserted with a null credential and
  // left every user unable to log in. A column silently dropped is worse than a table
  // visibly missing.

  it('excludes whole tables, and says which and why', async () => {
    const backup = await createBackup(db);
    const tables = backup.data.map((t) => t.table);

    expect(tables).not.toContain('sessions');
    expect(tables).not.toContain('email_verification_tokens');

    // Every exclusion carries a reason. "We have a backup" means nothing if what is *not* in
    // it is invisible.
    for (const exclusion of backup.manifest.excluded) {
      expect(exclusion.reason.length).toBeGreaterThan(10);
    }
  });

  it('includes password hashes, because a backup without them cannot restore', async () => {
    await makeUser('Credential Material Subject');
    const backup = await createBackup(db);
    const users = backup.data.find((t) => t.table === 'users');

    expect(users!.rows.length).toBeGreaterThan(0);
    expect(backup.manifest.containsCredentialMaterial).toBe(true);
    // Excluding this produces a database where nobody can sign in, and no checksum will
    // notice. The protection is the file mode and the manifest, not missing data.
    expect(users!.rows[0]).toHaveProperty('password_hash');
  });

  it('produces a users table that can actually be inserted back', async () => {
    await makeUser('Insertable Users Subject');
    const backup = await createBackup(db);
    const users = backup.data.find((t) => t.table === 'users')!;

    // Every NOT NULL column in the table is present in the exported rows. A restore that
    // passes verification and then fails on insert is the failure mode above.
    const rows = (await db.execute(
      sql.raw(`select column_name from information_schema.columns
               where table_name = 'users' and is_nullable = 'NO'`),
    )) as { rows?: { column_name: string }[] };
    for (const row of rows.rows ?? []) {
      expect(users.rows[0]).toHaveProperty(row.column_name);
    }
  });
});

describe('a backup can be checked without restoring it', () => {
  // "Is this backup intact?" is a question worth asking on a schedule, long before anybody
  // needs the answer urgently.
  it('passes on a backup it just made', async () => {
    expect(verifyBackup(await createBackup(db))).toEqual([]);
  });

  it('catches a row somebody edited by hand', async () => {
    await makeUser('Tamper Subject');
    const backup = await createBackup(db);
    const users = backup.data.find((t) => t.table === 'users')!;
    users.rows[0]!.display_name = 'Someone Else Entirely';

    const problems = verifyBackup(backup);
    expect(problems.some((p) => p.table === 'users' && /checksum mismatch/.test(p.problem))).toBe(true);
  });

  it('catches rows removed from the file', async () => {
    await makeUser('Row Removal Subject');
    const backup = await createBackup(db);
    const users = backup.data.find((t) => t.table === 'users')!;
    users.rows.pop();

    const problems = verifyBackup(backup);
    expect(problems.some((p) => /manifest says \d+ rows/.test(p.problem))).toBe(true);
  });

  it('catches a table dropped from the file entirely', async () => {
    await makeUser('Dropped Table Subject');
    const backup = await createBackup(db);
    backup.data = backup.data.filter((t) => t.table !== 'users');

    const problems = verifyBackup(backup);
    expect(problems.some((p) => p.table === 'users' && /missing from the data/.test(p.problem))).toBe(
      true,
    );
  });

  it('refuses a backup it does not understand', async () => {
    const backup = await createBackup(db);
    (backup.manifest as { version: number }).version = 99;
    expect(verifyBackup(backup)[0]?.table).toBe('(manifest)');
  });

  it('does not depend on column order for its checksum', () => {
    // A checksum that fails on identical data is worse than none: it teaches people to
    // ignore it.
    const a = [{ id: '1', name: 'x', tag: 't' }];
    const b = [{ tag: 't', name: 'x', id: '1' }];
    expect(checksumRows(a)).toBe(checksumRows(b));
  });
});

describe('restoring', () => {
  it('describes what it would do before doing it', async () => {
    const backup = await createBackup(db);
    const plan = await planRestore(db, backup);

    expect(plan.totalIncoming).toBe(backup.manifest.totalRows);
    expect(plan.targetIsEmpty).toBe(false);
    // Reference data comes from `db:migrate`, so re-inserting it is a constraint violation
    // rather than data recovery.
    expect(plan.tablesToSkip).toContain('roles');
  });

  it('refuses to restore into a populated database without being told twice', async () => {
    const backup = await createBackup(db);

    // A restore that silently overwrites a working database is how a routine recovery
    // becomes an outage.
    await expect(restoreBackup(db, backup)).rejects.toThrow(/already holds/);
  });

  it('refuses a corrupt backup before writing anything', async () => {
    await makeUser('Corrupt Backup Subject');
    const before = await countOf('users');
    const backup = await createBackup(db);
    const users = backup.data.find((t) => t.table === 'users')!;
    users.rows[0]!.display_name = 'Tampered';

    await expect(restoreBackup(db, backup, { force: true })).rejects.toThrow(/Refusing to restore/);
    // The point of verifying first: the target is untouched.
    expect(await countOf('users')).toBe(before);
  });

  it('writes rows back that were deleted', async () => {
    const userId = await makeUser('Restore Target With A Distinctive Headline');
    const backup = await createBackup(db);

    // Lose the record entirely, as a bad migration would.
    await db.execute(sql.raw(`delete from profiles where user_id = '${userId}'`));
    expect(await countOf('profiles')).toBeLessThan(backup.data.find((t) => t.table === 'profiles')!.rowCount);

    await restoreBackup(db, backup, { force: true });

    const restored = (await db.execute(
      sql.raw(`select headline from profiles where user_id = '${userId}'`),
    )) as { rows?: { headline: string }[] };
    expect(restored.rows?.[0]?.headline).toBe('Restore Target With A Distinctive Headline');
  });

  it('round-trips a value containing a quote without corrupting it', async () => {
    // The restore path builds SQL literals by hand. A value with a quote in it is the case
    // that breaks first, and it is exactly the case a user's display name hits.
    const tricky = `O'Brien "the builder" <script>alert(1)</script>`;
    const userId = await makeUser(`Exactly ${tricky}`);
    const backup = await createBackup(db);

    await db.execute(sql.raw(`delete from profiles where user_id = '${userId}'`));
    await restoreBackup(db, backup, { force: true });

    const restored = (await db.execute(
      sql.raw(`select headline from profiles where user_id = '${userId}'`),
    )) as { rows?: { headline: string }[] };
    expect(restored.rows?.[0]?.headline).toBe(`Exactly ${tricky}`);
  });

  it('round-trips null as null rather than as the four characters', async () => {
    const userId = await makeUser('Null Handling Subject');
    await db.execute(sql.raw(`update profiles set bio = null where user_id = '${userId}'`));
    const backup = await createBackup(db);

    await db.execute(sql.raw(`delete from profiles where user_id = '${userId}'`));
    await restoreBackup(db, backup, { force: true });

    const restored = (await db.execute(
      sql.raw(`select bio from profiles where user_id = '${userId}'`),
    )) as { rows?: { bio: string | null }[] };
    // `null` and `'null'` are different, and only one of them is an absent bio.
    expect(restored.rows?.[0]?.bio).toBeNull();
  });

  it('round-trips an array column', async () => {
    const userId = await makeUser('Array Column Subject');
    await db.execute(
      sql.raw(`update profiles set interests = '{a,b,c}' where user_id = '${userId}'`),
    );
    const backup = await createBackup(db);

    await db.execute(sql.raw(`delete from profiles where user_id = '${userId}'`));
    await restoreBackup(db, backup, { force: true });

    const restored = (await db.execute(
      sql.raw(`select interests from profiles where user_id = '${userId}'`),
    )) as { rows?: { interests: string[] }[] };
    expect(restored.rows?.[0]?.interests).toEqual(['a', 'b', 'c']);
  });

  it('reports what it wrote', async () => {
    const userId = await makeUser('Reported Writes Subject');
    const backup = await createBackup(db);

    // Lose something first, so there is genuinely something to write. Asserting
    // `totalWritten > 0` on an unchanged database depends on test order, which is how a
    // suite starts passing or failing for reasons nobody can reconstruct.
    await db.execute(sql.raw(`delete from profiles where user_id = '${userId}'`));

    const result = await restoreBackup(db, backup, { force: true });

    expect(result.totalWritten).toBeGreaterThan(0);
    expect(result.written.some((t) => t.table === 'profiles')).toBe(true);
    expect(result.skipped).toContain('roles');
  });

  it('distinguishes "had nothing to write" from "everything failed"', async () => {
    const backup = await createBackup(db);
    await restoreBackup(db, backup, { force: true });

    // Second restore of the same data: nothing is missing. "Wrote 0 rows" on its own is
    // ambiguous during an incident, so the two counts are reported together.
    const second = await restoreBackup(db, backup, { force: true });
    expect(second.totalWritten).toBe(0);
    expect(second.totalAlreadyPresent).toBeGreaterThan(0);
  });
});