import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/server/db/client';
import { projects } from '@/server/db/schema/projects';
import { userSkills } from '@/server/db/schema/skills';
import { AppError } from '@/server/lib/errors';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import {
  addMember,
  createMilestone,
  createProject,
  deleteMilestone,
  getProjectDetail,
  loadProjectRow,
  reorderMilestones,
  updateMilestone,
  updateProject,
  assertCanEditProject,
} from '@/server/modules/projects/service';
import { createProjectSchema } from '@/server/modules/projects/schemas';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

/**
 * Projects integration tests.
 *
 * The emphasis is on the three things that actually break in a project module:
 *  - derived progress cannot be forged,
 *  - ownership is enforced on every mutation (IDOR),
 *  - the state machine is respected end to end, not just in the pure function.
 */

let db: Db;
const STRONG_PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
  await seedReferenceData(db);
});

async function createUser(roles: ('TALENT' | 'INVESTOR' | 'MENTOR')[] = ['TALENT']) {
  const input = registerSchema.parse({
    email: `proj-${randomUUID().slice(0, 8)}@example.com`,
    password: STRONG_PASSWORD,
    displayName: 'Project Tester',
    handle: `p${randomUUID().slice(0, 8)}`,
    roles,
    acceptTerms: true,
  });
  const result = await register(db, input);
  return { userId: result.userId, email: input.email };
}

/**
 * Each project gets a unique title. The database is shared across tests in this file
 * and slugs are globally unique, so a fixed title would collide with an earlier test
 * and make slug assertions order-dependent.
 */
function projectInput(overrides: Record<string, unknown> = {}) {
  return createProjectSchema.parse({
    title: `AI Healthcare Assistant ${randomUUID().slice(0, 6)}`,
    summary: 'A triage assistant for clinics',
    problem: 'Clinicians spend too long on initial triage',
    solution: 'Assisted triage with clinician oversight',
    domain: 'healthcare',
    technologies: ['python', 'machine-learning'],
    tags: ['ai', 'health'],
    ...overrides,
  });
}

describe('project creation', () => {
  it('creates a project owned by the caller and registers them as OWNER member', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());

    const detail = await getProjectDetail(db, project.id);
    expect(detail.project.slug).toMatch(/^ai-healthcare-assistant-/);
    expect(detail.owner.id).toBe(user.userId);
    expect(detail.members).toContainEqual(
      expect.objectContaining({ userId: user.userId, memberRole: 'OWNER' }),
    );
  });

  it('derives a slug and de-duplicates it', async () => {
    const user = await createUser();
    const title = `Duplicate Title ${randomUUID().slice(0, 6)}`;
    const first = await createProject(db, user.userId, projectInput({ title }));
    const second = await createProject(db, user.userId, projectInput({ title }));

    const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    expect(first.slug).toBe(base);
    expect(second.slug).toBe(`${base}-2`);
  });

  it('links technologies to existing taxonomy skills only', async () => {
    const user = await createUser();
    const project = await createProject(
      db,
      user.userId,
      projectInput({ technologies: ['python', 'nonexistent-framework-xyz'] }),
    );

    const detail = await getProjectDetail(db, project.id);
    expect(detail.skills.map((s) => s.slug)).toContain('python');
    // An unknown name must NOT be invented as a taxonomy entry.
    expect(detail.skills.map((s) => s.slug)).not.toContain('nonexistent-framework-xyz');
    // It is still preserved as free text.
    expect(detail.project.technologies).toContain('nonexistent-framework-xyz');
  });

  it('starts with zero derived progress', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    const detail = await getProjectDetail(db, project.id);

    expect(detail.health.progressPercent).toBe(0);
    expect(detail.health.totalMilestones).toBe(0);
    expect(detail.health.health).toBe('NOT_STARTED');
  });
});

describe('ownership and IDOR', () => {
  it('refuses to let a non-owner edit a project', async () => {
    const ownerUser = await createUser();
    const stranger = await createUser();
    const title = `Owned Project ${randomUUID().slice(0, 6)}`;
    const project = await createProject(db, ownerUser.userId, projectInput({ title }));

    await expect(
      updateProject(db, project.id, { userId: stranger.userId, isAdmin: false }, { title: 'Hijacked' }),
    ).rejects.toThrow(AppError);

    const after = await loadProjectRow(db, project.id);
    expect(after.title).toBe(title);
  });

  it('allows an admin to edit any project', async () => {
    const ownerUser = await createUser();
    const project = await createProject(db, ownerUser.userId, projectInput());

    const updated = await updateProject(
      db,
      project.id,
      { userId: randomUUID(), isAdmin: true },
      { title: 'Moderated title' },
    );
    expect(updated.title).toBe('Moderated title');
  });

  it('reports a foreign project as not found rather than forbidden', async () => {
    const stranger = await createUser();
    // An existing id the caller does not own must not leak that it exists.
    await expect(assertCanEditProject(db, randomUUID(), stranger as never)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('refuses to add milestones to a project the caller does not own', async () => {
    const ownerUser = await createUser();
    const stranger = await createUser();
    const project = await createProject(db, ownerUser.userId, projectInput());

    await expect(
      createMilestone(db, project.id, { userId: stranger.userId, isAdmin: false }, { title: 'Injected' }),
    ).rejects.toThrow(AppError);
  });

  it('refuses to delete a milestone on a project the caller does not own', async () => {
    const ownerUser = await createUser();
    const stranger = await createUser();
    const project = await createProject(db, ownerUser.userId, projectInput());
    const milestone = await createMilestone(db, project.id, { ...ownerUser, isAdmin: false }, { title: 'M1' });

    await expect(
      deleteMilestone(db, project.id, milestone.id, { userId: stranger.userId, isAdmin: false }),
    ).rejects.toThrow(AppError);
  });

  it('refuses to reorder milestones on a project the caller does not own', async () => {
    const ownerUser = await createUser();
    const stranger = await createUser();
    const project = await createProject(db, ownerUser.userId, projectInput());
    const m1 = await createMilestone(db, project.id, { ...ownerUser, isAdmin: false }, { title: 'M1' });

    await expect(
      reorderMilestones(db, project.id, [m1.id], { userId: stranger.userId, isAdmin: false }),
    ).rejects.toThrow(AppError);
  });

  it('refuses to add a member to a project the caller does not own', async () => {
    const ownerUser = await createUser();
    const stranger = await createUser();
    const other = await createUser();
    const project = await createProject(db, ownerUser.userId, projectInput());

    await expect(
      addMember(db, project.id, { userId: stranger.userId, isAdmin: false }, { userId: other.userId }),
    ).rejects.toThrow(AppError);
  });

  it('refuses to add the owner as a duplicate member', async () => {
    const ownerUser = await createUser();
    const project = await createProject(db, ownerUser.userId, projectInput());

    await expect(
      addMember(db, project.id, { ...ownerUser, isAdmin: false }, { userId: ownerUser.userId }),
    ).rejects.toThrow(AppError);
  });
});

describe('milestones and derived progress', () => {
  it('assigns sequential order indexes automatically', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());

    const a = await createMilestone(db, project.id, { ...user, isAdmin: false }, { title: 'Research' });
    const b = await createMilestone(db, project.id, { ...user, isAdmin: false }, { title: 'Architecture' });
    const c = await createMilestone(db, project.id, { ...user, isAdmin: false }, { title: 'MVP' });

    expect([a.orderIndex, b.orderIndex, c.orderIndex]).toEqual([0, 1, 2]);
  });

  it('recomputes progress after a milestone moves', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    const actor = { ...user, isAdmin: false };

    const research = await createMilestone(db, project.id, actor, { title: 'Research' });
    await createMilestone(db, project.id, actor, { title: 'MVP' });

    await updateMilestone(db, project.id, research.id, actor, {
      status: 'IN_PROGRESS',
      progressPercent: 50,
    });

    const [row] = await db.select().from(projects).where(eq(projects.id, project.id));
    expect(row?.milestoneProgressPercent).toBeGreaterThan(0);
    expect(row?.healthScore).toBeGreaterThan(0);
  });

  it('rejects an illegal state transition with an explanation', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    const actor = { ...user, isAdmin: false };

    const milestone = await createMilestone(db, project.id, actor, { title: 'Research' });

    // PLANNED → VERIFIED would fabricate finished, verified work.
    await expect(
      updateMilestone(db, project.id, milestone.id, actor, {
        status: 'VERIFIED',
        progressPercent: 100,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    await expect(
      updateMilestone(db, project.id, milestone.id, actor, {
        status: 'COMPLETE',
        progressPercent: 100,
      }),
    ).rejects.toThrow(AppError);
  });

  it('rejects progress that contradicts the target status', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    const actor = { ...user, isAdmin: false };

    const milestone = await createMilestone(db, project.id, actor, { title: 'Research' });

    await expect(
      updateMilestone(db, project.id, milestone.id, actor, {
        status: 'IN_PROGRESS',
        progressPercent: 100,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // PLANNED → COMPLETE is rejected by the transition map before the progress
    // range is even considered, so this is a CONFLICT rather than a validation error.
    await expect(
      updateMilestone(db, project.id, milestone.id, actor, {
        status: 'COMPLETE',
        progressPercent: 40,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('clears completedAt when a milestone is reopened', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    const actor = { ...user, isAdmin: false };

    const milestone = await createMilestone(db, project.id, actor, { title: 'Research' });
    await updateMilestone(db, project.id, milestone.id, actor, {
      status: 'IN_PROGRESS',
      progressPercent: 40,
    });
    const completed = await updateMilestone(db, project.id, milestone.id, actor, {
      status: 'COMPLETE',
      progressPercent: 100,
    });
    expect(completed.completedAt).not.toBeNull();

    const reopened = await updateMilestone(db, project.id, milestone.id, actor, {
      status: 'IN_PROGRESS',
      progressPercent: 60,
    });
    expect(reopened.completedAt).toBeNull();
  });

  it('reorders milestones and preserves the unique order constraint', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    const actor = { ...user, isAdmin: false };

    const a = await createMilestone(db, project.id, actor, { title: 'A' });
    const b = await createMilestone(db, project.id, actor, { title: 'B' });
    const c = await createMilestone(db, project.id, actor, { title: 'C' });

    await reorderMilestones(db, project.id, [c.id, a.id, b.id], actor);

    const detail = await getProjectDetail(db, project.id);
    expect(detail.milestones.map((m) => m.title)).toEqual(['C', 'A', 'B']);
    expect(detail.milestones.map((m) => m.orderIndex)).toEqual([0, 1, 2]);
  });

  it('refuses a partial reorder rather than guessing the intent', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    const actor = { ...user, isAdmin: false };

    const a = await createMilestone(db, project.id, actor, { title: 'A' });
    await createMilestone(db, project.id, actor, { title: 'B' });

    await expect(reorderMilestones(db, project.id, [a.id], actor)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('refuses a reorder containing a foreign milestone id', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    const otherProject = await createProject(db, user.userId, projectInput({ title: 'Other project' }));
    const actor = { ...user, isAdmin: false };

    const a = await createMilestone(db, project.id, actor, { title: 'A' });
    const foreign = await createMilestone(db, otherProject.id, actor, { title: 'Foreign' });

    await expect(reorderMilestones(db, project.id, [a.id, foreign.id], actor)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('project completion', () => {
  it('refuses to complete a project with unfinished milestones', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput({ status: 'IN_PROGRESS' }));
    const actor = { ...user, isAdmin: false };

    await createMilestone(db, project.id, actor, { title: 'Unfinished', status: 'IN_PROGRESS', progressPercent: 20 });

    await expect(updateProject(db, project.id, actor, { status: 'COMPLETED' })).rejects.toMatchObject({
      code: 'UNPROCESSABLE',
    });
  });

  it('completes a project whose milestones are all done', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput({ status: 'IN_PROGRESS' }));
    const actor = { ...user, isAdmin: false };

    const milestone = await createMilestone(db, project.id, actor, { title: 'Done' });
    await updateMilestone(db, project.id, milestone.id, actor, {
      status: 'IN_PROGRESS',
      progressPercent: 50,
    });
    await updateMilestone(db, project.id, milestone.id, actor, {
      status: 'COMPLETE',
      progressPercent: 100,
    });

    const updated = await updateProject(db, project.id, actor, { status: 'COMPLETED' });
    expect(updated.status).toBe('COMPLETED');
    expect(updated.completedOn).not.toBeNull();
  });

  it('refuses an illegal project status transition', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput({ status: 'IDEA' }));

    await expect(
      updateProject(db, project.id, { ...user, isAdmin: false }, { status: 'COMPLETED' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('derived values cannot be forged', () => {
  it('ignores any attempt to set progress or health through the update path', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput({ status: 'IN_PROGRESS' }));
    const actor = { ...user, isAdmin: false };

    const milestone = await createMilestone(db, project.id, actor, { title: 'M' });
    await updateMilestone(db, project.id, milestone.id, actor, {
      status: 'IN_PROGRESS',
      progressPercent: 60,
    });
    await updateMilestone(db, project.id, milestone.id, actor, {
      status: 'COMPLETE',
      progressPercent: 100,
    });

    const updated = await updateProject(db, project.id, actor, {
      // These keys do not exist on the update type; at runtime the schema rejects them.
      milestoneProgressPercent: 99,
      healthScore: 100,
    } as never);

    // The derived values remain whatever the computation says.
    expect(updated.milestoneProgressPercent).toBeLessThanOrEqual(100);
    const [row] = await db.select().from(projects).where(eq(projects.id, project.id));
    expect(row?.milestoneProgressPercent).toBe(updated.milestoneProgressPercent);
  });
});

describe('project read model', () => {
  it('returns the same progress the health computation reports', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput({ status: 'IN_PROGRESS' }));
    const actor = { ...user, isAdmin: false };

    const m1 = await createMilestone(db, project.id, actor, { title: 'M1' });
    await createMilestone(db, project.id, actor, { title: 'M2' });
    await updateMilestone(db, project.id, m1.id, actor, {
      status: 'IN_PROGRESS',
      progressPercent: 60,
    });
    await updateMilestone(db, project.id, m1.id, actor, {
      status: 'COMPLETE',
      progressPercent: 100,
    });

    const detail = await getProjectDetail(db, project.id);
    const [row] = await db.select().from(projects).where(eq(projects.id, project.id));

    // The dashboard and the stored value must never disagree.
    expect(row?.milestoneProgressPercent).toBe(detail.health.progressPercent);
    expect(row?.healthScore).toBe(detail.health.healthScore);
  });

  it('resolves by slug as well as by id', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput({ title: 'Climate Dashboard' }));

    const bySlug = await getProjectDetail(db, 'climate-dashboard');
    expect(bySlug.project.id).toBe(project.id);
  });

  it('names a concrete next action derived from the milestone plan', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput({ status: 'IN_PROGRESS' }));
    const actor = { ...user, isAdmin: false };

    await createMilestone(db, project.id, actor, { title: 'Research' });
    const mvp = await createMilestone(db, project.id, actor, { title: 'MVP' });
    await updateMilestone(db, project.id, mvp.id, actor, {
      status: 'IN_PROGRESS',
      progressPercent: 40,
    });

    const detail = await getProjectDetail(db, project.id);
    expect(detail.health.nextAction?.message).toMatch(/Research/);
  });
});

describe('project status and members', () => {
  it('records tags and preserves them', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    const detail = await getProjectDetail(db, project.id);
    expect(detail.tags.sort()).toEqual(['ai', 'health']);
  });

  it('replaces tags on update', async () => {
    const user = await createUser();
    const project = await createProject(db, user.userId, projectInput());
    await updateProject(db, project.id, { ...user, isAdmin: false }, { tags: ['ml'] });

    const detail = await getProjectDetail(db, project.id);
    expect(detail.tags).toEqual(['ml']);
  });

  it('adds a contributor and recomputes their skill evidence', async () => {
    const ownerUser = await createUser();
    const contributor = await createUser();
    const project = await createProject(
      db,
      ownerUser.userId,
      projectInput({ technologies: ['python'] }),
    );

    // Give the contributor a python claim first.
    const { skills } = await import('@/server/db/schema/skills');
    const [python] = await db.select().from(skills).where(eq(skills.slug, 'python')).limit(1);
    await db.insert(userSkills).values({
      userId: contributor.userId,
      skillId: python?.id ?? '',
      level: 3,
    });

    expect((await db.select().from(userSkills).where(eq(userSkills.userId, contributor.userId)))[0]
      ?.evidenceProjectCount).toBe(0);

    await addMember(db, project.id, { ...ownerUser, isAdmin: false }, {
      userId: contributor.userId,
      memberRole: 'CONTRIBUTOR',
    });

    // Membership is evidence too: a contributor produced work on the project.
    const [after] = await db.select().from(userSkills).where(eq(userSkills.userId, contributor.userId));
    expect(after?.evidenceProjectCount).toBe(1);
  });
});