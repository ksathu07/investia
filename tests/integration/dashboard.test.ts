import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { userSkills } from '@/server/db/schema/skills';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { createProject } from '@/server/modules/projects/service';
import { addUserSkill } from '@/server/modules/skills/service';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { generateAssessment } from '@/server/modules/potential/service';
import { buildDashboard } from '@/server/modules/dashboard/service';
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
      email: `dash-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Dash ${randomUUID().slice(0, 4)}`,
      handle: `q${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

async function makeProject(userId: string): Promise<string> {
  const row = await createProject(db, userId, {
    title: 'Accessible ledger',
    summary: 'An open-source double-entry ledger.',
    status: 'IN_PROGRESS',
    isPublic: true,
    technologies: [],
    tags: [],
    complexityLevel: 3,
  });
  return row.id;
}

describe('the dashboard has no headline number', () => {
  // The temptation in a dashboard like this is one big figure at the top. Every one of the
  // tests below exists to make that failure loud if somebody adds one later.

  it('reports counts and gaps, never a single score', async () => {
    const userId = await makeUser();
    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'python' }));
    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'docker' }));
    await makeProject(userId);

    const dashboard = await buildDashboard(db, userId);

    // Nothing that reads as "this person is X".
    expect(dashboard).not.toHaveProperty('score');
    expect(dashboard).not.toHaveProperty('potentialScore');
    expect(dashboard).not.toHaveProperty('rank');
    expect(dashboard).not.toHaveProperty('percentile');
    expect(JSON.stringify(dashboard)).not.toMatch(/chance of|probability of success|likelihood/i);
  });

  it('puts the verified / self-reported split at the centre', async () => {
    const userId = await makeUser();
    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'python' }));
    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'docker' }));

    const dashboard = await buildDashboard(db, userId);

    expect(dashboard.skills.total).toBe(2);
    // Claimed and nobody has looked. That is the honest description of both.
    expect(dashboard.skills.selfReported).toBe(2);
    expect(dashboard.skills.verified).toBe(0);
    // The strongest claims first, because those are the ones verification would change most.
    expect(dashboard.skills.unverified).toHaveLength(2);
  });

  it('moves a claim out of self-reported only when something verifies it', async () => {
    const userId = await makeUser();
    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'python' }));
    const before = await buildDashboard(db, userId);
    expect(before.skills.verified).toBe(0);

    // Written the way the verification workflow writes it: somebody else, with a timestamp.
    const [claim] = await db
      .select()
      .from(userSkills)
      .where(eq(userSkills.userId, userId))
      .limit(1);
    await db
      .update(userSkills)
      .set({
        verificationStatus: 'MENTOR_VERIFIED',
        verifiedBy: await makeUser(),
        verifiedAt: new Date(),
      })
      .where(eq(userSkills.id, claim!.id));

    const after = await buildDashboard(db, userId);
    expect(after.skills.verified).toBe(1);
    expect(after.skills.selfReported).toBe(0);
  });
});

describe('gaps are facts about records', () => {
  it('says plainly that unverified skills are unverified', async () => {
    const userId = await makeUser();
    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'python' }));

    const dashboard = await buildDashboard(db, userId);
    const gap = dashboard.gaps.find((g) => g.kind === 'TRUST_IS_SELF_REPORTED');

    expect(gap).toBeDefined();
    expect(gap?.detail).toMatch(/self-reported/i);
    expect(gap?.actionUrl).toBeTruthy();
  });

  it('notices claimed skills with no evidence behind them', async () => {
    const userId = await makeUser();
    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'python' }));

    const dashboard = await buildDashboard(db, userId);
    expect(dashboard.gaps.some((g) => g.kind === 'ATTACH_EVIDENCE')).toBe(true);
    expect(dashboard.evidence.total).toBe(0);
  });

  it('says the potential engine has not run rather than reporting zero dimensions', async () => {
    const userId = await makeUser();
    const dashboard = await buildDashboard(db, userId);

    expect(dashboard.potential).toBeNull();
    expect(dashboard.gaps.some((g) => g.kind === 'COMPUTE_POTENTIAL')).toBe(true);
  });

  it('distinguishes unmeasured dimensions from measured-as-zero', async () => {
    const userId = await makeUser();
    await generateAssessment(db, userId);

    const dashboard = await buildDashboard(db, userId);
    expect(dashboard.potential).not.toBeNull();
    expect(dashboard.potential!.measuredDimensions + dashboard.potential!.unmeasuredDimensions).toBe(13);

    // A bare profile measures almost nothing, and saying "13 dimensions" would read as a
    // full assessment. The unmeasured list is the honest half of it.
    expect(dashboard.potential!.unmeasuredDimensions).toBeGreaterThan(0);
    expect(dashboard.potential!.unmeasured).toContain('technical_capability');
  });
});

describe('activity is derived from rows, never generated', () => {
  it('lists the records that exist', async () => {
    const userId = await makeUser();
    const projectId = await makeProject(userId);

    const dashboard = await buildDashboard(db, userId);
    expect(dashboard.activity.some((a) => a.kind === 'PROJECT_UPDATED')).toBe(true);
    expect(dashboard.activity.some((a) => a.actionUrl === `/projects/${projectId}`)).toBe(true);
  });

  it('has nothing to show for an empty profile', async () => {
    const dashboard = await buildDashboard(db, await makeUser());
    expect(dashboard.activity).toHaveLength(0);
    expect(dashboard.work.total).toBe(0);
    expect(dashboard.skills.total).toBe(0);
  });
});

describe('the dashboard is nobody else business', () => {
  it('never mixes one user records into another dashboard', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await addUserSkill(db, a, createUserSkillSchema.parse({ skillSlug: 'python' }));
    await addUserSkill(db, b, createUserSkillSchema.parse({ skillSlug: 'docker' }));
    await addUserSkill(db, b, createUserSkillSchema.parse({ skillSlug: 'kubernetes' }));

    const forA = await buildDashboard(db, a);
    const forB = await buildDashboard(db, b);

    expect(forA.skills.total).toBe(1);
    expect(forB.skills.total).toBe(2);
    expect(forA.skills.unverified.map((s) => s.name)).not.toContain('Docker');
  });
});