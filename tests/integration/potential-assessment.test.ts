import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { potentialAssessments, potentialDimensionScores } from '@/server/db/schema/ai';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { createProjectSchema } from '@/server/modules/projects/schemas';
import { createProject } from '@/server/modules/projects/service';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { addUserSkill } from '@/server/modules/skills/service';
import { createEvidence } from '@/server/modules/verification/service';
import {
  ENGINE_VERSION,
  generateAssessment,
  getLatestAssessment,
  loadDimensionScores,
} from '@/server/modules/potential/service';
import { snapshotHash, loadEngineInput } from '@/server/modules/potential/signals';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

let db: Db;
const PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
  await seedReferenceData(db);
});

async function makeUser(): Promise<string> {
  const result = await register(
    db,
    registerSchema.parse({
      email: `pot-${Math.random().toString(36).slice(2, 10)}@example.com`,
      password: PASSWORD,
      displayName: 'Assessed',
      handle: `p${Math.random().toString(36).slice(2, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

const self = (userId: string) => ({ userId, isAdmin: false });

/** Give a user enough material for the engine to have something to measure. */
async function seedRichProfile(userId: string) {
  for (const title of ['Alpha', 'Beta', 'Gamma']) {
    const project = await createProject(
      db,
      userId,
      createProjectSchema.parse({ title: `${title} ${Math.random().toString(36).slice(2, 6)}` }),
    );
    await createEvidence(db, self(userId), {
      subjectType: 'PROJECT',
      subjectId: project.id,
      sourceType: 'PROJECT_ARTIFACT',
      title: `Artefact for ${title}`,
    });
  }
  await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'python' }));
}

describe('assessment persistence', () => {
  it('creates an assessment with a dimension row per dimension', async () => {
    const userId = await makeUser();
    await seedRichProfile(userId);

    const { assessment, created, dimensions } = await generateAssessment(db, userId);

    expect(created).toBe(true);
    expect(assessment.engineVersion).toBe(ENGINE_VERSION);
    expect(assessment.evidenceSnapshotHash).toHaveLength(64);
    expect(dimensions).toHaveLength(13);

    const rows = await loadDimensionScores(db, assessment.id);
    expect(rows).toHaveLength(13);
    expect(new Set(rows.map((row) => row.dimension)).size).toBe(13);
  });

  it('is advisory and has no caller-settable composite', async () => {
    const userId = await makeUser();
    await seedRichProfile(userId);

    const { assessment } = await generateAssessment(db, userId);

    // Advisory is persisted true and there is no code path to set it false, because there
    // is no decision here for it to gate.
    expect(assessment.isAdvisory).toBe(true);

    const columns = Object.keys(assessment);
    expect(columns).not.toContain('overallScore');
    expect(columns).not.toContain('potentialScore');
    expect(columns).not.toContain('compositeScore');
    expect(columns).not.toContain('successProbability');
  });

  it('is idempotent for unchanged data', async () => {
    // An assessment history full of identical rows is unreadable, and `computedAt` moves
    // on every call, so the snapshot hash has to be the idempotence key.
    const userId = await makeUser();
    await seedRichProfile(userId);

    const first = await generateAssessment(db, userId);
    const second = await generateAssessment(db, userId);

    expect(second.created).toBe(false);
    expect(second.assessment.id).toBe(first.assessment.id);

    const all = await db
      .select()
      .from(potentialAssessments)
      .where(eq(potentialAssessments.userId, userId));
    expect(all).toHaveLength(1);
  });

  it('writes a new assessment when the profile changes', async () => {
    const userId = await makeUser();
    await seedRichProfile(userId);
    const first = await generateAssessment(db, userId);

    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'sql' }));
    const second = await generateAssessment(db, userId);

    expect(second.created).toBe(true);
    expect(second.assessment.evidenceSnapshotHash).not.toBe(first.assessment.evidenceSnapshotHash);
    expect((await getLatestAssessment(db, userId))?.id).toBe(second.assessment.id);

    const all = await db
      .select()
      .from(potentialAssessments)
      .where(eq(potentialAssessments.userId, userId));
    expect(all).toHaveLength(2);
  });

  it('can be forced to recompute', async () => {
    const userId = await makeUser();
    await seedRichProfile(userId);
    await generateAssessment(db, userId);

    const forced = await generateAssessment(db, userId, { force: true });
    expect(forced.created).toBe(true);
  });

  it('persists the formula so a score can be recomputed from stored data', async () => {
    const userId = await makeUser();
    await seedRichProfile(userId);

    const { assessment } = await generateAssessment(db, userId);
    const rows = await db
      .select()
      .from(potentialDimensionScores)
      .where(eq(potentialDimensionScores.assessmentId, assessment.id));

    const withFormula = rows.filter((row) => row.formula.length > 0);
    expect(withFormula.length).toBeGreaterThan(0);

    for (const row of withFormula) {
      expect(row.reasoning.length).toBeGreaterThan(0);
      for (const entry of row.formula) {
        expect(typeof entry.input).toBe('string');
        expect(typeof entry.weight).toBe('number');
        expect(typeof entry.contribution).toBe('number');
      }
    }
  });

  it('reports no composite total in the strengths or gaps lists', async () => {
    const userId = await makeUser();
    await seedRichProfile(userId);

    const { assessment } = await generateAssessment(db, userId);

    // These are dimension *labels*, never a number or a verdict.
    for (const label of [...assessment.strengths, ...assessment.developmentGaps]) {
      expect(typeof label).toBe('string');
      expect(label).not.toMatch(/\d+\/100/);
      expect(label.toLowerCase()).not.toContain('potential');
    }
  });

  it('recommends only actions traceable to a measured gap', async () => {
    const userId = await makeUser();
    await seedRichProfile(userId);

    const { assessment, dimensions } = await generateAssessment(db, userId);
    const measured = new Map(
      dimensions.map((dimension) => [dimension.dimension, dimension.score]),
    );

    for (const action of assessment.recommendedNextActions) {
      // An ungrounded suggestion is exactly what this platform refuses to produce.
      expect(action.dimension).toBeDefined();
      const score = measured.get(action.dimension as never);
      expect(score).not.toBeNull();
      expect(score as number).toBeLessThan(45);
    }
  });

  it('records insufficient data rather than guessing', async () => {
    const userId = await makeUser();
    const { assessment, patterns, dimensions } = await generateAssessment(db, userId);

    // An empty profile is the honest test case: everything unmeasurable, one label.
    for (const dimension of dimensions) {
      expect(dimension.score).toBeNull();
      expect(dimension.confidence).toBe('LOW');
    }
    expect(patterns).toHaveLength(1);
    expect(patterns[0]?.pattern).toBe('INSUFFICIENT_EVIDENCE');
    expect(assessment.overallConfidence).toBe('LOW');
    expect(assessment.strengths).toHaveLength(0);
    expect(assessment.developmentGaps).toHaveLength(0);
    expect(assessment.recommendedNextActions).toHaveLength(0);
  });

  it('reports LOW overall confidence when most dimensions are unmeasured', async () => {
    const userId = await makeUser();
    const { assessment } = await generateAssessment(db, userId);
    expect(assessment.overallConfidence).toBe('LOW');
  });

  it('never scores a dimension from evidence belonging to somebody else', async () => {
    const [userA, userB] = [await makeUser(), await makeUser()];
    await seedRichProfile(userA);

    const inputB = await loadEngineInput(db, userB, new Date());
    expect(inputB.projects).toHaveLength(0);
    expect(inputB.evidenceCount).toBe(0);
    expect(inputB.skills).toHaveLength(0);
  });
});

describe('snapshot hash', () => {
  it('is stable for identical inputs', async () => {
    const userId = await makeUser();
    await seedRichProfile(userId);
    const now = new Date();

    const first = snapshotHash(await loadEngineInput(db, userId, now));
    const second = snapshotHash(await loadEngineInput(db, userId, now));
    expect(first).toBe(second);
  });

  it('changes when a measured value changes', async () => {
    const userId = await makeUser();
    await seedRichProfile(userId);
    const now = new Date();
    const before = snapshotHash(await loadEngineInput(db, userId, now));

    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'docker' }));
    const after = snapshotHash(await loadEngineInput(db, userId, now));

    expect(after).not.toBe(before);
  });
});
