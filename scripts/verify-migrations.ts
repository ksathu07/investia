import { sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Db } from '../src/server/db/client';
import { closeDb, getDb } from '../src/server/db/client';
import { queryRows } from '../src/server/db/raw';
import { logger } from '../src/server/lib/logger';

/**
 * Database verification.
 *
 * "Migrations ran" is not proof that the schema is correct. This asserts the
 * invariants the application depends on — including the compliance and AI-safety
 * invariants — so a broken or partially applied migration fails loudly instead of
 * surfacing later as a runtime error or, worse, as a compliance breach.
 */

const EXPECTED_TABLES = [
  'users',
  'roles',
  'role_capabilities',
  'user_roles',
  'sessions',
  'email_verification_tokens',
  'organizations',
  'organization_members',
  'profiles',
  'profile_links',
  'profile_privacy',
  'education',
  'experiences',
  'achievements',
  'goals',
  'certifications',
  'learning_activities',
  'assessments',
  'skills',
  'user_skills',
  'project_skills',
  'projects',
  'project_members',
  'project_milestones',
  'project_metrics',
  'project_tags',
  'evidence',
  'verification_records',
  'verification_submissions',
  'reports',
  'moderation_actions',
  'ai_twins',
  'ai_insights',
  'potential_assessments',
  'potential_dimension_scores',
  'ai_runs',
  'mentor_profiles',
  'mentor_expertise',
  'mentor_requests',
  'mentor_sessions',
  'mentor_feedback',
  'opportunities',
  'opportunity_matches',
  'talent_index',
  'support_campaigns',
  'support_milestones',
  'support_contributions',
  'support_disputes',
  'support_state_history',
  'notifications',
  'notification_preferences',
  'message_threads',
  'message_thread_participants',
  'messages',
  'audit_logs',
  'jobs',
  'rate_limit_buckets',
  'documents',
  'document_extractions',
] as const;

/**
 * Columns that must NEVER exist. Their presence would mean the support model had
 * drifted towards modelling a security (equity/returns) or a predictive verdict.
 * See docs/SECURITY.md §Compliance and docs/AI_ARCHITECTURE.md §Guardrails.
 */
const FORBIDDEN_COLUMNS: { label: string; pattern: RegExp; scope?: 'ai' | 'support' }[] = [
  { label: 'equity/security interest', pattern: /equity/i },
  { label: 'ownership stake', pattern: /ownership|share_class|share_count|valuation/i },
  { label: 'financial return promise', pattern: /dividend|\broi\b|expected_return|profit_share/i },
  { label: 'predictive verdict', pattern: /success_probability|chance_of|will_succeed/i },
  { label: 'sensitive-attribute inference', pattern: /ethnicity|religion|caste|health_condition|sexual_orientation|political_affiliation/i },
  { label: 'automated credit decision', pattern: /credit_score|creditworthiness/i },
];

const CRITICAL_INDEXES = [
  'users_email_normalized_uq',
  'users_handle_uq',
  'sessions_token_hash_uq',
  'evidence_subject_idx',
  'user_skills_user_skill_uq',
  'projects_slug_uq',
  'project_milestones_order_uq',
  'notifications_user_unread_idx',
  'talent_index_skills_gin_idx',
  'audit_logs_created_idx',
  'support_contributions_idempotency_uq',
  'ai_runs_prompt_idx',
];

/**
 * Invariants that must exist *by name*.
 *
 * These replace what used to be floor counts — "at least 30 check constraints" — and floors
 * are why this script passed against a schema that had not been migrated. A floor is set low
 * enough to tolerate a partial migration, which means it also tolerates a *missing* one:
 * two constraints were added in Phase 9 and `db:verify` reported success without them
 * applied. A named check either exists or it does not.
 *
 * Each of these encodes a rule that was previously a comment:
 *  - `riskDisclosureVersion` claimed to be "enforced by the UI component" and was not
 *  - `mentor_requests_no_self_mentorship` claimed to prevent self-mentorship and could not,
 *    because the check referenced a column that did not exist on that table
 */
const CRITICAL_CHECK_CONSTRAINTS = [
  // Compliance: support may never model a security or a return.
  'support_campaigns_no_investment_kind',
  'support_campaigns_public_requires_disclosure',
  'support_campaigns_approved_is_public',
  'support_contributions_monetary_requires_amount',
  'support_milestones_release_range',
  // Messaging: a blank message is not a message.
  'messages_body_not_blank',
  // Reports cannot be closed without saying what was decided.
  'reports_resolved_requires_resolution',
  // "Not measured" must not be stored as zero, and a match score must stay in range.
  'potential_dimension_score_range',
  'opportunity_matches_score_range',
  'opportunities_openings_positive',
  'opportunities_award_non_negative',
];

/**
 * Compare the migrations on disk against the ones the database has applied.
 *
 * Pure, and exported so it can be tested without a database. The bug this exists to prevent
 * is specific and repeatable: edit a schema, run `db:verify`, get a green tick, and ship
 * code written against columns that do not exist.
 */
export function compareMigrationLedger(
  expected: number,
  applied: number,
  newestTag: string | null,
): string | null {
  if (expected === applied) return null;

  if (applied < expected) {
    return (
      `schema is behind: ${expected - applied} migration(s) on disk have not been applied ` +
      `(ledger has ${applied}, journal expects ${expected}). ` +
      `Run \`npm run db:migrate\`${newestTag ? ` — the newest is ${newestTag}` : ''}. ` +
      `This check is read-only by design so it can be pointed at production; verifying a ` +
      `stale schema reports success, which is worse than not checking at all.`
    );
  }

  return (
    `schema is ahead of the journal: ${applied} applied but only ${expected} on disk. ` +
    `The database has migrations this checkout does not contain.`
  );
}

/**
 * Foreign keys that must exist *by name*.
 *
 * The referential rules the product depends on: a verification record points at evidence and
 * at whoever reviewed it, a contribution points at the campaign it was made to, a message
 * points at the thread it belongs to. Losing any of these does not crash anything obvious —
 * it leaves an orphaned record that looks valid.
 */
const CRITICAL_FOREIGN_KEYS = [
  'evidence_user_id_users_id_fk',
  'verification_records_evidence_id_evidence_id_fk',
  'verification_records_reviewer_id_users_id_fk',
  'verification_records_revoked_by_users_id_fk',
  'support_contributions_campaign_id_support_campaigns_id_fk',
  'support_contributions_contributor_id_users_id_fk',
  'messages_thread_id_message_threads_id_fk',
  'messages_sender_id_users_id_fk',
  'messages_removed_by_users_id_fk',
  'document_extractions_document_id_documents_id_fk',
];

/**
 * Migration ledger check.
 *
 * `db:verify` does not apply migrations — it is read-only on purpose, so it can be pointed at
 * production without writing to it. That makes it easy to run it after editing a schema and
 * believe a migration had been applied. Comparing the journal against the applied ledger is
 * the check that catches that, and unlike a count of tables it fails for the specific reason.
 */
async function verifyMigrationLedger(db: Db): Promise<string[]> {
  let journal: { entries?: { tag?: string }[] };
  try {
    journal = JSON.parse(
      readFileSync(join(process.cwd(), 'drizzle', 'meta', '_journal.json'), 'utf8'),
    ) as { entries?: { tag?: string }[] };
  } catch {
    return ['could not read drizzle/meta/_journal.json; cannot tell whether the schema is current'];
  }

  const tags = (journal.entries ?? []).map((entry) => entry.tag).filter(Boolean) as string[];
  const expected = journal.entries?.length ?? 0;

  let applied = 0;
  try {
    const rows = await queryRows<{ count: number }>(
      db,
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    applied = rows[0]?.count ?? 0;
  } catch {
    return ['the drizzle migration ledger is unreadable; has any migration ever been applied?'];
  }

  const drift = compareMigrationLedger(expected, applied, tags[tags.length - 1] ?? null);
  return drift ? [drift] : [];
}

async function verify(): Promise<void> {
  const db = await getDb();
  const failures: string[] = [];

  // First, and before anything else: is this even the schema the code expects? Every other
  // check below is meaningless against a database that has not been migrated.
  failures.push(...(await verifyMigrationLedger(db)));

  const tableRows = await queryRows<{ table_name: string }>(
    db,
    sql`select table_name from information_schema.tables where table_schema = 'public'`,
  );
  const tableNames = new Set(tableRows.map((r) => r.table_name));

  const missing = EXPECTED_TABLES.filter((t) => !tableNames.has(t));
  if (missing.length > 0) failures.push(`missing tables: ${missing.join(', ')}`);

  const expectedSet = new Set<string>(EXPECTED_TABLES);
  const knownExtras = new Set(['drizzle', 'drizzle_migrations', '__drizzle_migrations']);
  const unexpected = [...tableNames].filter((t) => !expectedSet.has(t) && !knownExtras.has(t));
  if (unexpected.length > 0) failures.push(`unexpected tables: ${unexpected.join(', ')}`);

  const columns = await queryRows<{ table_name: string; column_name: string }>(
    db,
    sql`select table_name, column_name from information_schema.columns where table_schema = 'public'`,
  );
  for (const { table_name, column_name } of columns) {
    for (const rule of FORBIDDEN_COLUMNS) {
      if (rule.pattern.test(column_name)) {
        failures.push(
          `forbidden column "${table_name}.${column_name}" (${rule.label}) — matches ${rule.pattern}`,
        );
      }
    }
  }

  const enumRows = await queryRows<{ typname: string }>(
    db,
    sql`select t.typname from pg_type t
        join pg_namespace n on n.oid = t.typnamespace
        where t.typtype = 'e' and n.nspname = 'public'`,
  );
  if (enumRows.length < 40) {
    // A generous floor rather than a name: enum *values* are what matter and those are
    // checked per-value by the application and the schema guardrail test, not here.
    failures.push(`expected at least 40 enum types, found ${enumRows.length}`);
  }

  const fkRows = await queryRows<{ conname: string }>(
    db,
    sql`select conname from pg_constraint where contype = 'f'`,
  );
  const fkNames = new Set(fkRows.map((row) => row.conname));
  const missingFks = CRITICAL_FOREIGN_KEYS.filter((name) => !fkNames.has(name));
  if (missingFks.length > 0) {
    failures.push(`missing foreign keys (records could be orphaned): ${missingFks.join(', ')}`);
  }
  const fkCount = fkNames.size;

  const checkRows = await queryRows<{ conname: string }>(
    db,
    sql`select conname from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace`,
  );
  const checkNames = new Set(checkRows.map((row) => row.conname));
  const missingChecks = CRITICAL_CHECK_CONSTRAINTS.filter((name) => !checkNames.has(name));
  if (missingChecks.length > 0) {
    // A named invariant that has silently disappeared is a compliance finding, not a
    // cosmetic one. Listed individually so the message says which rule is unprotected.
    failures.push(`missing check constraints (invariants not enforced): ${missingChecks.join(', ')}`);
  }
  // Still counted, for the log line, but no longer used as a pass/fail floor.
  const checkCount = checkNames.size;

  const indexRows = await queryRows<{ indexname: string }>(
    db,
    sql`select indexname from pg_indexes where schemaname = 'public'`,
  );
  const indexNames = new Set(indexRows.map((r) => r.indexname));
  const missingIndexes = CRITICAL_INDEXES.filter((n) => !indexNames.has(n));
  if (missingIndexes.length > 0) failures.push(`missing critical indexes: ${missingIndexes.join(', ')}`);

  // Partial-uniqueness invariant: many twin versions, exactly one current.
  const dualCurrent = await queryRows<{ count: number }>(
    db,
    sql`select count(*)::int as count from (
          select user_id from ai_twins where superseded_at is null
          group by user_id having count(*) > 1
        ) x`,
  );
  if ((dualCurrent[0]?.count ?? 0) > 0) {
    failures.push('ai_twins permits multiple current twins per user');
  }

  logger().info(
    {
      tables: tableNames.size,
      enums: enumRows.length,
      foreignKeys: fkCount,
      checkConstraints: checkCount,
      indexes: indexNames.size,
      columns: columns.length,
    },
    'database verification summary',
  );

  if (failures.length > 0) {
    for (const failure of failures) logger().error({ failure }, 'database verification failure');
    throw new Error(`Database verification failed with ${failures.length} problem(s)`);
  }
  logger().info({}, 'database verification passed');
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  verify()
    .then(() => closeDb())
    .catch((error: unknown) => {
      logger().error({ err: error }, 'database verification failed');
      process.exitCode = 1;
      void closeDb();
    });
}

export { verify };