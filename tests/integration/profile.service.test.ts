import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/server/db/client';
import { profiles, users } from '@/server/db/schema/identity';
import { education, experiences, goals } from '@/server/db/schema/profile-content';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import {
  createEducationSchema,
  updateEducationSchema,
  createExperienceSchema,
  updateProfileSchema,
} from '@/server/modules/profile/schemas';
import {
  deleteEducation,
  getEducation,
  getCompletion,
  listEducation,
  recomputeProfileCompletion,
  updatePrivacy,
  updateProfile,
  visibleSectionsFor,
} from '@/server/modules/profile/service';
import { addUserSkill, listUserSkills } from '@/server/modules/skills/service';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { DEFAULT_SECTION_VISIBILITY } from '@/server/modules/profile/privacy';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

/**
 * Profile integration tests.
 *
 * The load-bearing assertions here are about privacy and ownership: a public profile
 * must not carry a section the owner hid, and no request path may reach another
 * person's record.
 */

let db: Db;
const STRONG_PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
  await seedReferenceData(db);
});

async function createUser() {
  const input = registerSchema.parse({
    email: `prof-${randomUUID().slice(0, 8)}@example.com`,
    password: STRONG_PASSWORD,
    displayName: 'Profile Tester',
    handle: `pr${randomUUID().slice(0, 8)}`,
    roles: ['TALENT'],
    acceptTerms: true,
  });
  const result = await register(db, input);
  return { userId: result.userId, handle: input.handle, email: input.email };
}

async function addEducation(userId: string, overrides: Record<string, unknown> = {}) {
  const input = createEducationSchema.parse({
    institution: 'Northfield University',
    degree: 'BSc',
    fieldOfStudy: 'Computer Science',
    startDate: '2021-08-01',
    endDate: '2024-06-01',
    gradeValue: 8.4,
    gradeScale: 10,
    ...overrides,
  });

  const { toDateColumn } = await import('@/server/modules/profile/schemas');
  const [row] = await db
    .insert(education)
    .values({
      userId,
      institution: input.institution,
      degree: input.degree ?? null,
      fieldOfStudy: input.fieldOfStudy ?? null,
      startDate: toDateColumn(input.startDate),
      endDate: toDateColumn(input.endDate),
      gradeValue: input.gradeValue === null || input.gradeValue === undefined ? null : String(input.gradeValue),
      gradeScale: input.gradeScale ?? null,
      verificationStatus: 'SELF_REPORTED',
    })
    .returning();
  if (!row) throw new Error('insert failed');
  await recomputeProfileCompletion(db, userId);
  return row;
}

describe('profile update', () => {
  it('applies a partial update without clearing untouched fields', async () => {
    const user = await createUser();
    await updateProfile(db, user.userId, { headline: 'Building ML tools' });
    await updateProfile(db, user.userId, { bio: 'I work on applied machine learning.' });

    const { getProfileRow } = await import('@/server/modules/profile/service');
    const row = await getProfileRow(db, user.userId);
    expect(row?.headline).toBe('Building ML tools');
    expect(row?.bio).toBe('I work on applied machine learning.');
  });

  it('clears a field when explicitly set to null', async () => {
    const user = await createUser();
    await updateProfile(db, user.userId, { headline: 'Temporary' });
    await updateProfile(db, user.userId, { headline: null });

    const { getProfileRow } = await import('@/server/modules/profile/service');
    const row = await getProfileRow(db, user.userId);
    expect(row?.headline).toBeNull();
  });

  it('never allows a client to set derived or server-owned fields', () => {
    // The schema is strict, so an attempt is a validation error rather than a
    // silently ignored field.
    expect(() =>
      updateProfileSchema.parse({ profileCompletion: 100, isAdmin: true }),
    ).toThrow();

    expect(() => updateProfileSchema.parse({ verificationStatus: 'ORGANIZATION_VERIFIED' })).toThrow();
  });

it('strips control characters from user text', async () => {
    const user = await createUser();
    // A NUL and a bell character embedded in the middle of the text.
    const dirty = `Clean${String.fromCharCode(0)}text${String.fromCharCode(7)}here`;
    const parsed = updateProfileSchema.parse({ headline: dirty });
    await updateProfile(db, user.userId, { headline: parsed.headline });

    const { getProfileRow } = await import('@/server/modules/profile/service');
    const row = await getProfileRow(db, user.userId);
    expect(row?.headline).toBe('Cleantexthere');
  });

  it('recomputes completion from real data', async () => {
    const user = await createUser();
    expect((await getCompletion(db, user.userId)).percent).toBe(0);

    await updateProfile(db, user.userId, { headline: 'A headline', bio: 'A bio' });
    const partial = await getCompletion(db, user.userId);
    expect(partial.percent).toBeGreaterThan(0);

    await addEducation(user.userId);
    await addUserSkill(db, user.userId, createUserSkillSchema.parse({ skillSlug: 'python', level: 3 }));
    const fuller = await getCompletion(db, user.userId);

    expect(fuller.percent).toBeGreaterThan(partial.percent);
    // The breakdown tells the user what would raise it.
    expect(fuller.nextSteps.length).toBeGreaterThan(0);
  });

  it('stores completion on the profile row', async () => {
    const user = await createUser();
    await updateProfile(db, user.userId, { headline: 'Something' });
    const [row] = await db.select().from(profiles).where(eq(profiles.userId, user.userId));
    expect(row?.profileCompletion).toBeGreaterThan(0);
  });
});

describe('education records', () => {
  it('creates and lists a record', async () => {
    const user = await createUser();
    const record = await addEducation(user.userId);
    const rows = await listEducation(db, user.userId);
    expect(rows.map((r) => r.id)).toContain(record.id);
  });

  it('stores a grade pair and rejects a half pair', () => {
    expect(() => createEducationSchema.parse({ institution: 'Some University', gradeValue: 8 })).toThrow();
    expect(() => createEducationSchema.parse({ institution: 'Some University', gradeScale: 10 })).toThrow();
    expect(() =>
      createEducationSchema.parse({ institution: 'Some University', gradeValue: 8, gradeScale: 10 }),
    ).not.toThrow();
  });

  it('rejects endDate before startDate', () => {
    expect(() =>
      createEducationSchema.parse({
        institution: 'Some University',
        startDate: '2024-06-01',
        endDate: '2021-08-01',
      }),
    ).toThrow();
  });

  it('rejects an impossible calendar date', () => {
    expect(() =>
      createEducationSchema.parse({ institution: 'Some University', startDate: '2026-02-31' }),
    ).toThrow();
  });

  it('cannot read another user record', async () => {
    const ownerUser = await createUser();
    const stranger = await createUser();
    const record = await addEducation(ownerUser.userId);

    // Not found, not forbidden: a 403 would confirm the record exists.
    await expect(getEducation(db, stranger.userId, record.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('cannot delete another user record', async () => {
    const ownerUser = await createUser();
    const stranger = await createUser();
    const record = await addEducation(ownerUser.userId);

    await expect(deleteEducation(db, stranger.userId, record.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    const rows = await listEducation(db, ownerUser.userId);
    expect(rows.map((r) => r.id)).toContain(record.id);
  });

  it('lists only the caller own records', async () => {
    const userA = await createUser();
    const userB = await createUser();
    await addEducation(userA.userId, { institution: 'Alpha University' });
    await addEducation(userB.userId, { institution: 'Beta University' });

    const rows = await listEducation(db, userA.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.institution).toBe('Alpha University');
  });

  it('allows a partial patch that supplies only one half of the grade pair', () => {
    // A learner may set a scale before recording a grade.
    expect(() => updateEducationSchema.parse({ gradeScale: 10 })).not.toThrow();
  });
});

describe('privacy', () => {
  it('defaults contact details to private and everything else to public', async () => {
    const user = await createUser();
    const { getPrivacy } = await import('@/server/modules/profile/service');
    expect(DEFAULT_SECTION_VISIBILITY.CONTACT).toBe('PRIVATE');

    const privacy = await getPrivacy(db, user.userId);
    const contact = privacy.find((p) => p.section === 'CONTACT');
    expect(contact?.visibility).toBe('PRIVATE');
  });

  it('lets the owner see every section of their own profile', async () => {
    const user = await createUser();
    await updatePrivacy(db, user.userId, [{ section: 'EDUCATION', visibility: 'PRIVATE' }]);

    const visible = await visibleSectionsFor(db, user.userId, {
      userId: user.userId,
      isAdmin: false,
    });
    expect(visible.has('EDUCATION')).toBe(true);
  });

  it('hides a private section from an anonymous viewer', async () => {
    const user = await createUser();
    await updatePrivacy(db, user.userId, [{ section: 'EDUCATION', visibility: 'PRIVATE' }]);

    const visible = await visibleSectionsFor(db, user.userId, {
      userId: null,
      isAdmin: false,
    });
    expect(visible.has('EDUCATION')).toBe(false);
    expect(visible.has('PROJECTS')).toBe(true);
  });

  it('hides a private section from another authenticated user', async () => {
    const user = await createUser();
    const stranger = await createUser();
    await updatePrivacy(db, user.userId, [{ section: 'SKILLS', visibility: 'PRIVATE' }]);

    const visible = await visibleSectionsFor(db, user.userId, {
      userId: stranger.userId,
      isAdmin: false,
    });
    expect(visible.has('SKILLS')).toBe(false);
  });

  it('shows a private section to a moderator', async () => {
    const user = await createUser();
    await updatePrivacy(db, user.userId, [{ section: 'EDUCATION', visibility: 'PRIVATE' }]);

    const visible = await visibleSectionsFor(db, user.userId, {
      userId: randomUUID(),
      isAdmin: true,
    });
    expect(visible.has('EDUCATION')).toBe(true);
  });

  it('restores the default when a privacy row is removed', async () => {
    const user = await createUser();
    await updatePrivacy(db, user.userId, [{ section: 'PROJECTS', visibility: 'PRIVATE' }]);

    const { profilePrivacy } = await import('@/server/db/schema/identity');
    await db.delete(profilePrivacy).where(eq(profilePrivacy.userId, user.userId));

    const visible = await visibleSectionsFor(db, user.userId, { userId: null, isAdmin: false });
    // Deleting a privacy row must never *hide* data by accident, nor expose it
    // beyond the default: PROJECTS defaults to PUBLIC, so it returns.
    expect(visible.has('PROJECTS')).toBe(true);
  });

  it('treats CONNECTIONS as private until a connections graph exists', async () => {
    const user = await createUser();
    await updatePrivacy(db, user.userId, [{ section: 'CONNECTIONS', visibility: 'CONNECTIONS' }]);

    const visible = await visibleSectionsFor(db, user.userId, { userId: null, isAdmin: false });
    // There is no connections graph yet; treating an unevaluable audience as
    // "everyone" would be a privacy bug.
    expect(visible.has('CONNECTIONS')).toBe(false);
  });
});

describe('skills on the profile', () => {
  it('starts self-reported and keeps the level user-declared', async () => {
    const user = await createUser();
    const claim = await addUserSkill(db, user.userId, createUserSkillSchema.parse({ skillSlug: 'python', level: 4 }));

    expect(claim.verificationStatus).toBe('SELF_REPORTED');
    expect(claim.level).toBe(4);
  });

  it('counts project evidence once a project uses the skill', async () => {
    const user = await createUser();
    const { createProject } = await import('@/server/modules/projects/service');
    const { createProjectSchema } = await import('@/server/modules/projects/schemas');

    await addUserSkill(db, user.userId, createUserSkillSchema.parse({ skillSlug: 'python', level: 3 }));
    await createProject(
      db,
      user.userId,
      createProjectSchema.parse({
        title: `Python Tool ${randomUUID().slice(0, 6)}`,
        technologies: ['python'],
      }),
    );

    const [row] = await listUserSkills(db, user.userId);
    expect(row?.evidence.projects).toBe(1);
  });

  it('refuses a duplicate skill claim', async () => {
    const user = await createUser();
    await addUserSkill(db, user.userId, createUserSkillSchema.parse({ skillSlug: 'python', level: 3 }));
    await expect(addUserSkill(db, user.userId, createUserSkillSchema.parse({ skillSlug: 'python', level: 4 }))).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('refuses an unknown skill slug', async () => {
    const user = await createUser();
    await expect(
      addUserSkill(db, user.userId, createUserSkillSchema.parse({ skillSlug: 'not-a-real-skill', level: 3 })),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('registration defaults', () => {
  it('creates a profile row that starts empty rather than pre-filled', async () => {
    const user = await createUser();
    const [row] = await db.select().from(profiles).where(eq(profiles.userId, user.userId));
    expect(row?.profileCompletion).toBe(0);
    expect(row?.headline).toBeNull();
  });

  it('never exposes another user profile row through the identity loader', async () => {
    const user = await createUser();
    const { loadIdentityByHandle } = await import('@/server/modules/profile/service');
    const identity = await loadIdentityByHandle(db, user.handle);
    expect(identity.userId).toBe(user.userId);
    // The identity shape has no email field at all — contact details are not part of
    // the public read model, rather than being filtered out of it.
    expect(Object.keys(identity).sort()).toEqual(['displayName', 'handle', 'userId']);
  });

  it('reports a deactivated account as not found by handle', async () => {
    const user = await createUser();
    await db.update(users).set({ status: 'DEACTIVATED' }).where(eq(users.id, user.userId));

    const { loadIdentityByHandle } = await import('@/server/modules/profile/service');
    await expect(loadIdentityByHandle(db, user.handle)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('experience records', () => {
  it('rejects a current role that also has an end date', () => {
    expect(() =>
      createExperienceSchema.parse({
        organizationName: 'Acme',
        title: 'Engineer',
        isCurrent: true,
        endDate: '2025-01-01',
      }),
    ).toThrow();
  });

  it('accepts a current role without an end date', () => {
    expect(() =>
      createExperienceSchema.parse({
        organizationName: 'Acme',
        title: 'Engineer',
        isCurrent: true,
      }),
    ).not.toThrow();
  });

  it('stores an experience scoped to its owner', async () => {
    const user = await createUser();
    const [row] = await db
      .insert(experiences)
      .values({
        userId: user.userId,
        organizationName: 'Acme',
        title: 'Engineer',
        isCurrent: true,
      })
      .returning();
    expect(row?.userId).toBe(user.userId);
    expect(row?.endDate).toBeNull();
  });
});

describe('goals', () => {
  it('stores target skills and clamps progress to the allowed range', async () => {
    const user = await createUser();
    const [row] = await db
      .insert(goals)
      .values({
        userId: user.userId,
        horizon: 'SHORT',
        title: 'Learn machine learning',
        targetSkillSlugs: ['machine-learning', 'python'],
        progressPercent: 40,
      })
      .returning();
    expect(row?.targetSkillSlugs).toEqual(['machine-learning', 'python']);

    // The database check constraint is the backstop for an out-of-range value.
    await expect(
      db.insert(goals).values({
        userId: user.userId,
        horizon: 'SHORT',
        title: 'Bad',
        progressPercent: 150,
      }),
    ).rejects.toThrow();
  });

  it('does not let one user read another goals', async () => {
    const userA = await createUser();
    const userB = await createUser();
    await db.insert(goals).values({ userId: userA.userId, horizon: 'SHORT', title: 'A goal' });

    const { listGoals } = await import('@/server/modules/profile/service');
    expect(await listGoals(db, userB.userId)).toHaveLength(0);
  });
});