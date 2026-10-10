import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareMigrationLedger } from '../../scripts/verify-migrations';

/**
 * The trap this exists for.
 *
 * `db:verify` is read-only by design — it can be pointed at production without writing to it.
 * That means running it after editing a schema verifies the *previous* schema. It reported
 * success that way for two phases, because its checks were floors ("at least 30 check
 * constraints") rather than names: a floor is set low enough to tolerate a partial migration,
 * which means it also tolerates a missing one.
 */
describe('migration ledger drift', () => {
  it('says nothing when the database matches the journal', () => {
    expect(compareMigrationLedger(8, 8, '0007_nullable_profile_attribution')).toBeNull();
  });

  it('fails when a migration on disk has not been applied', () => {
    const failure = compareMigrationLedger(9, 8, '0008_never_applied');
    expect(failure).toBeTruthy();
    // The message has to be actionable: how many are behind, and what to run.
    expect(failure).toContain('1 migration(s) on disk have not been applied');
    expect(failure).toContain('npm run db:migrate');
    expect(failure).toContain('0008_never_applied');
  });

  it('counts every pending migration, not just the newest', () => {
    expect(compareMigrationLedger(12, 8, '0011_last')).toContain('4 migration(s)');
  });

  it('reports the opposite drift separately', () => {
    // A database ahead of the checkout is a different problem with a different answer, and
    // silently merging it into "behind" would send somebody to run the wrong command.
    const failure = compareMigrationLedger(8, 10, null);
    expect(failure).toContain('ahead of the journal');
    expect(failure).not.toContain('db:migrate');
  });
});

describe('the invariants the schema is supposed to enforce', () => {
  // These are named in the verification script, not counted. A named constraint either exists
  // or it does not, which is the only kind of check that survives adding two more of them.

  const source = readFileSync(join(process.cwd(), 'scripts', 'verify-migrations.ts'), 'utf8');

  it.each([
    ['support_campaigns_public_requires_disclosure'],
    ['support_campaigns_approved_is_public'],
    ['support_campaigns_no_investment_kind'],
    ['support_contributions_monetary_requires_amount'],
    ['messages_body_not_blank'],
    ['reports_resolved_requires_resolution'],
    ['potential_dimension_score_range'],
    ['opportunity_matches_score_range'],
  ])('verifies %s by name rather than by count', (constraint) => {
    expect(source).toContain(`'${constraint}'`);
  });

  it('verifies referential rules by name too', () => {
    expect(source).toContain("'verification_records_evidence_id_evidence_id_fk'");
    expect(source).toContain("'support_contributions_campaign_id_support_campaigns_id_fk'");
    expect(source).toContain("'messages_thread_id_message_threads_id_fk'");
  });

  it('does not gate on a minimum count of constraints', () => {
    // A floor is what let a stale schema pass. Its removal is the actual fix.
    expect(source).not.toMatch(/checkCount < /);
    expect(source).not.toMatch(/fkCount < /);
  });
});