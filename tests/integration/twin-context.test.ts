import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { projectMembers, projects } from '@/server/db/schema/projects';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { createProjectSchema } from '@/server/modules/projects/schemas';
import { createProject } from '@/server/modules/projects/service';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { addUserSkill } from '@/server/modules/skills/service';
import { createEvidence } from '@/server/modules/verification/service';
import {
  buildTwinContext,
  deriveContextConfidence,
  type TwinContextInput,
} from '@/server/modules/ai-twin/context';
import { buildTwinContextForUser, loadTwinContextInput } from '@/server/modules/ai-twin/service';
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
  const input = registerSchema.parse({
    email: `twin-${Math.random().toString(36).slice(2, 10)}@example.com`,
    password: PASSWORD,
    displayName: 'Twin Tester',
    handle: `t${Math.random().toString(36).slice(2, 8)}`,
    roles: ['TALENT'],
    acceptTerms: true,
  });
  const result = await register(db, input);
  return result.userId;
}



const baseInput = (userId: string): TwinContextInput => ({
  userId,
  displayName: 'Twin Tester',
  headline: 'Backend engineer',
  bio: 'Builds things.',
  locationRegion: 'Karnataka',
  profileCompletionPercent: 40,
  evidence: [],
  projects: [],
  skills: [],
  education: [],
  experiences: [],
  goals: [],
});

/**
 * Mutate the derived `counts` the way a real load would, since `buildTwinContext` is what
 * computes them from `evidence` and the confidence rule reads `counts`.
 */
const withEvidence = (
  facts: ReturnType<typeof evidenceFact>[],
): ReturnType<typeof buildTwinContext> => {
  const context = buildTwinContext(baseInput('user-1'));
  context.evidence = facts;
  context.counts.evidence = facts.length;
  context.counts.verifiedEvidence = facts.filter(
    (fact) => fact.verificationStatus === 'DOCUMENT_VERIFIED',
  ).length;
  return context;
};

/** Minimal actor for the verification service. */
const self = (userId: string) => ({ userId, isAdmin: false });

const evidenceFact = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  label: `Evidence ${id}`,
  subjectType: 'USER_SKILL',
  verificationStatus: 'SELF_REPORTED',
  capturedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('twin context: determinism', () => {
  it('produces an identical hash for identical input', () => {
    const input = baseInput('user-1');
    input.evidence = [evidenceFact('e2'), evidenceFact('e1')];

    expect(buildTwinContext(input).contextHash).toBe(buildTwinContext(input).contextHash);
  });

  it('is insensitive to input ordering', () => {
    // Twin idempotence depends on this: two queries returning the same rows in a
    // different order must not look like a change in the person's profile.
    const forward = baseInput('user-1');
    forward.evidence = [evidenceFact('e1'), evidenceFact('e2')];

    const reversed = baseInput('user-1');
    reversed.evidence = [...forward.evidence].reverse();

    expect(buildTwinContext(forward).contextHash).toBe(buildTwinContext(reversed).contextHash);
  });

  it('changes the hash when a fact changes', () => {
    const before = baseInput('user-1');
    const after = baseInput('user-1');
    after.headline = 'Frontend engineer';

    expect(buildTwinContext(before).contextHash).not.toBe(buildTwinContext(after).contextHash);
  });

  it('gives two identical profiles different hashes', () => {
    // Otherwise two users with the same details would collide in any hash-keyed cache.
    expect(buildTwinContext(baseInput('user-1')).contextHash).not.toBe(
      buildTwinContext(baseInput('user-2')).contextHash,
    );
  });
});

describe('twin context: allow-list', () => {
  it('carries only the fields it was given', () => {
    const context = buildTwinContext(baseInput('user-1'));

    expect(Object.keys(context.profile).sort()).toEqual([
      'bio',
      'displayName',
      'headline',
      'locationRegion',
      'profileCompletionPercent',
    ]);
  });

  it('has no field that could carry a precise address', () => {
    // The allow-list is the privacy control: a field that does not exist cannot leak.
    const context = buildTwinContext(baseInput('user-1'));
    expect(Object.keys(context.profile)).not.toContain('address');
    expect(Object.keys(context.profile)).not.toContain('coordinates');
  });

  it('bounds unbounded free text', () => {
    const input = baseInput('user-1');
    input.bio = 'x'.repeat(5000);
    expect(buildTwinContext(input).profile.bio).toHaveLength(600);
  });
});

describe('twin context: confidence', () => {
  it('is LOW with no evidence at all', () => {
    // A confident answer built on nothing is worse than no answer.
    const context = buildTwinContext(baseInput('user-1'));
    expect(deriveContextConfidence(context)).toBe('LOW');
  });

  it('is LOW for a couple of unchecked links', () => {
    // One or two self-reported links is not a signal; calling it MEDIUM would let a
    // near-empty profile look better-founded than it is.
    expect(deriveContextConfidence(withEvidence([evidenceFact('e1'), evidenceFact('e2')]))).toBe(
      'LOW',
    );
  });

  it('is MEDIUM for unchecked evidence and HIGH only for verified volume', () => {
    // Six unchecked links is *some* signal, but not much: the user says they did these
    // things and nobody has checked. MEDIUM, never HIGH.
    const unchecked = Array.from({ length: 6 }, (_, i) => evidenceFact(`e${i}`));
    expect(deriveContextConfidence(withEvidence(unchecked))).toBe('MEDIUM');

    const verified = Array.from({ length: 6 }, (_, i) =>
      evidenceFact(`e${i}`, { verificationStatus: 'DOCUMENT_VERIFIED' }),
    );
    expect(deriveContextConfidence(withEvidence(verified))).toBe('HIGH');
  });

  it('is MEDIUM when a single verified artefact exists', () => {
    // Volume saturates: one checked document is worth more than five unchecked links,
    // but it does not make the picture confident on its own.
    const one = withEvidence([evidenceFact('e1', { verificationStatus: 'DOCUMENT_VERIFIED' })]);
    expect(deriveContextConfidence(one)).toBe('MEDIUM');
  });
});

describe('twin context: loading from the database', () => {
  it('assembles real profile data for a user', async () => {
    const userId = await makeUser();

    const project = await createProject(db, userId,
      createProjectSchema.parse({ title: 'Ledger Service', technologies: ['python'] }),
    );
    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'python' }));
    await createEvidence(db, self(userId), {
      subjectType: 'PROJECT',
      subjectId: project.id,
      sourceType: 'PROJECT_ARTIFACT',
      title: 'Deployment log',
      detail: 'Production deploy of the ledger service',
    });

    const context = await buildTwinContextForUser(db, userId);

    expect(context.counts.projects).toBe(1);
    expect(context.counts.evidence).toBe(1);
    expect(context.counts.skills).toBe(1);
    expect(context.evidence[0]?.label).toBe('Deployment log');
    // Newly attached evidence is self-reported until somebody checks it.
    expect(context.counts.verifiedEvidence).toBe(0);
    expect(deriveContextConfidence(context)).toBe('LOW');
  });

  it("excludes another user's projects and evidence entirely", async () => {
    const [userA, userB] = [await makeUser(), await makeUser()];
    const projectA = await createProject(db, userA,
      createProjectSchema.parse({ title: 'Owned by A' }),
    );
    await createEvidence(db, self(userA), {
      subjectType: 'PROJECT',
      subjectId: projectA.id,
      sourceType: 'PROJECT_ARTIFACT',
      title: 'A evidence',
    });

    const contextB = await buildTwinContextForUser(db, userB);
    expect(contextB.evidence).toHaveLength(0);
    expect(contextB.projects).toHaveLength(0);
  });

  it('includes evidence a collaborator wrote about a project you own', async () => {
    // `evidence.user_id` is the author, not the subject's owner. Filtering on authorship
    // alone would hide a mentor's corroboration from the person it concerns.
    const [owner, collaborator] = [await makeUser(), await makeUser()];
    const project = await createProject(db, owner,
      createProjectSchema.parse({ title: 'Shared Work' }),
    );

    await db
      .insert(projectMembers)
      .values({ projectId: project.id, userId: collaborator, memberRole: 'CONTRIBUTOR' })
      .onConflictDoNothing();

    await createEvidence(db, self(collaborator), {
      subjectType: 'PROJECT',
      subjectId: project.id,
      sourceType: 'PROJECT_ARTIFACT',
      title: 'I worked on this',
    });

    const ownerContext = await buildTwinContextForUser(db, owner);
    expect(ownerContext.evidence.map((fact) => fact.label)).toContain('I worked on this');
  });

  it('treats finished and abandoned projects as history', async () => {
    const userId = await makeUser();
    const done = await createProject(db, userId,
      createProjectSchema.parse({ title: 'Shipped' }),
    );
    const stopped = await createProject(db, userId,
      createProjectSchema.parse({ title: 'Dropped' }),
    );
    const active = await createProject(db, userId,
      createProjectSchema.parse({ title: 'Current' }),
    );

    for (const [project, status] of [
      [done, 'COMPLETED'],
      [stopped, 'ABANDONED'],
      [active, 'IN_PROGRESS'],
    ] as const) {
      await db
        .update(projects)
        // The database requires a completion date, which is the right constraint: a
        // "completed" project with no end date is an unverifiable claim.
        .set({ status, completedOn: status === 'COMPLETED' ? new Date().toISOString().slice(0, 10) : null })
        .where(eq(projects.id, project.id));
    }

    const context = await buildTwinContextForUser(db, userId);
    expect(context.counts.projects).toBe(1);
    expect(context.counts.archivedProjects).toBe(2);
  });

  it('is stable across repeated loads', async () => {
    // The idempotence guarantee end to end: rebuilding must not look like a change.
    const userId = await makeUser();
    await createProject(db, userId, createProjectSchema.parse({ title: 'Steady' }));

    const first = await loadTwinContextInput(db, userId);
    const second = await loadTwinContextInput(db, userId);

    expect(buildTwinContext(first).contextHash).toBe(buildTwinContext(second).contextHash);
  });
});
