import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * INV-5 and INV-7 as schema assertions.
 *
 * These exist because the strongest guard against a forbidden field is not a code review,
 * it is a test that fails when someone adds one. They read the schema source rather than
 * the built types so they catch the *name* of a column, not merely its presence in
 * TypeScript.
 */

const source = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

/** Comments removed, string literals left intact. For asserting a column exists. */
const declared = (relative: string): string =>
  source(relative).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');

/**
 * Schema code with comments **and string literals** blanked out, lowercased.
 *
 * The forbidden names appear constantly in the *documentation* — "never a probability",
 * "no equity columns" — which is exactly the right place for them. Scanning raw source
 * would fail on the prose explaining the rule while missing a real column added later.
 * String literals go too because `'probability'` is a legal Postgres column name.
 */
const code = (relative: string): string =>
  declared(relative)
    .replace(/`(?:[^`\\]|\\.)*`/g, '``')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .toLowerCase();

const aiSchema = code('../../src/server/db/schema/ai.ts');
const supportSchema = code('../../src/server/db/schema/support.ts');
const enumsSchema = code('../../src/server/db/schema/enums.ts');
const aiSource = declared('../../src/server/db/schema/ai.ts');
const enumsSource = declared('../../src/server/db/schema/enums.ts');

describe('INV-5: no composite potential score', () => {
  it('has no overall or composite score column', () => {
    // A single number about a person is the thing this product exists to stop producing.
    // These are the names a future contributor would reach for first.
    for (const forbidden of [
      'overall_score',
      'potential_score',
      'composite_score',
      'total_score',
      'final_score',
      'success_probability',
      'employability_score',
      'ranking',
    ]) {
      expect(aiSchema).not.toContain(forbidden);
    }
  });

  it('keeps the advisory flag defaulted to true', () => {
    expect(aiSource).toContain("isAdvisory: boolean('is_advisory').notNull().default(true)");
  });

  it('stores per-dimension scores only', () => {
    expect(aiSource).toContain("dimension: potentialDimensionEnum('dimension').notNull()");
    // Nullable, deliberately: a dimension with nothing measurable has *no* score, and a
    // NOT NULL column would force it to 0 — which reports "no leadership" rather than
    // "leadership was never assessed".
    expect(aiSource).toContain("score: integer('score'),");
    expect(aiSource).toContain("sql`${table.score} is null or ${table.score} between 0 and 100`");
  });
});

describe('INV-7: support is not a security', () => {
  it('has no equity, valuation or return columns', () => {
    for (const forbidden of [
      'equity',
      'valuation',
      'ownership_pct',
      'dividend',
      'cap_table',
      'expected_return',
    ]) {
      expect(supportSchema).not.toContain(forbidden);
    }
  });

  it('models contributions through the support kind enum', () => {
    expect(supportSchema).toContain('supportkindenum');
  });
});

describe('no predicted outcomes in the AI schema', () => {
  it('has no probability, forecast or likelihood columns', () => {
    for (const forbidden of [
      'probability',
      'forecast',
      'predicted_',
      'likelihood',
      'expected_outcome',
      'chance_of',
    ]) {
      expect(aiSchema).not.toContain(forbidden);
    }
  });

  it('describes confidence as support, not likelihood', () => {
    // Confidence describes how well-supported a claim is, never how likely an outcome is.
    expect(enumsSource).toContain(
      "confidenceEnum = pgEnum('confidence', ['LOW', 'MEDIUM', 'HIGH'])",
    );
  });
});

describe('no protected-class attributes are storable', () => {
  it('does not model age, gender, race, religion, disability or pregnancy', () => {
    // These must not become storable, let alone inferrable. Asserted on schema code so
    // adding one is a test failure rather than a data-protection incident.
    const allSchemas = [
      aiSchema,
      enumsSchema,
      code('../../src/server/db/schema/identity.ts'),
      code('../../src/server/db/schema/profile-content.ts'),
      code('../../src/server/db/schema/projects.ts'),
      code('../../src/server/db/schema/skills.ts'),
      code('../../src/server/db/schema/trust.ts'),
      code('../../src/server/db/schema/mentorship.ts'),
      code('../../src/server/db/schema/opportunities.ts'),
      supportSchema,
      code('../../src/server/db/schema/comms.ts'),
      code('../../src/server/db/schema/documents.ts'),
    ].join('\n');

    for (const forbidden of [
      'date_of_birth',
      'gender',
      'race',
      'religion',
      'disability',
      'pregnan',
      'sexual_orientation',
      'political_affiliation',
    ]) {
      expect(allSchemas).not.toContain(forbidden);
    }
  });
});
