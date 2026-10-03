import { sql } from 'drizzle-orm';
import { pathToFileURL } from 'node:url';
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

async function verify(): Promise<void> {
  const db = await getDb();
  const failures: string[] = [];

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
    failures.push(`expected at least 40 enum types, found ${enumRows.length}`);
  }

  const fkRows = await queryRows<{ count: number }>(
    db,
    sql`select count(*)::int as count from pg_constraint where contype = 'f'`,
  );
  const fkCount = fkRows[0]?.count ?? 0;
  if (fkCount < 70) failures.push(`expected at least 70 foreign keys, found ${fkCount}`);

  const checkRows = await queryRows<{ count: number }>(
    db,
    sql`select count(*)::int as count from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace`,
  );
  const checkCount = checkRows[0]?.count ?? 0;
  if (checkCount < 30) failures.push(`expected at least 30 check constraints, found ${checkCount}`);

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