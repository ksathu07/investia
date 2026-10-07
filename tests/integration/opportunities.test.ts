import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { opportunities, opportunityMatches } from '@/server/db/schema/opportunities';
import { userSkills } from '@/server/db/schema/skills';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import {
  cacheMatchesFor,
  closeOpportunity,
  createOpportunity,
  getOpportunity,
  listOpenOpportunities,
  matchOpportunitiesFor,
  matchesForOpportunity,
  publishOpportunity,
} from '@/server/modules/opportunities/service';
import { addUserSkill } from '@/server/modules/skills/service';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { createEvidence } from '@/server/modules/verification/service';
import { listNotifications } from '@/server/modules/notifications/service';
import { NOTIFICATION_KEYS } from '@/server/modules/notifications/keys';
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
      email: `opp-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Seeker ${randomUUID().slice(0, 4)}`,
      handle: `o${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

const self = (userId: string) => ({ userId, isAdmin: false });

async function makeOpportunity(
  postedBy: string,
  overrides: Record<string, unknown> = {},
) {
  const row = await createOpportunity(db, postedBy, {
    title: `Backend engineer ${randomUUID().slice(0, 4)}`,
    opportunityType: 'JOB',
    description: 'Build and maintain data services.',
    requiredSkillSlugs: ['python'],
    preferredSkillSlugs: ['docker'],
    isRemote: true,
    ...overrides,
  });
  return row;
}

describe('posting an opportunity', () => {
  it('starts as a DRAFT, never OPEN', async () => {
    // Publishing is a separate, reviewable act.
    const postedBy = await makeUser();
    const row = await makeOpportunity(postedBy);
    expect(row.status).toBe('DRAFT');
    expect(await listOpenOpportunities(db)).not.toContainEqual(row);
  });

  it('refuses an unknown skill rather than silently dropping it', async () => {
    const postedBy = await makeUser();
    // A typo in a required skill would make the posting match nobody, with no clue why.
    await expect(
      makeOpportunity(postedBy, { requiredSkillSlugs: ['not-a-real-skill'] }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('refuses an opportunity that ends before it starts', async () => {
    const postedBy = await makeUser();
    await expect(
      makeOpportunity(postedBy, {
        startsOn: '2026-07-01T00:00:00.000Z',
        endsOn: '2026-06-01T00:00:00.000Z',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('refuses to publish something nobody could match', async () => {
    const postedBy = await makeUser();
    const row = await makeOpportunity(postedBy, { requiredSkillSlugs: [], isRemote: false });
    await expect(publishOpportunity(db, postedBy, row.id)).rejects.toMatchObject({
      code: 'UNPROCESSABLE',
    });
  });

  it('only the poster may publish or close', async () => {
    const poster = await makeUser();
    const stranger = await makeUser();
    const row = await makeOpportunity(poster);

    await expect(publishOpportunity(db, stranger, row.id)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(closeOpportunity(db, stranger, row.id)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    await publishOpportunity(db, poster, row.id);
    expect((await getOpportunity(db, row.id)).status).toBe('OPEN');
  });
});

describe('matching for one person', () => {
  it('ranks a matching opportunity above an unrelated one', async () => {
    const poster = await makeUser();
    const seeker = await makeUser();
    await addUserSkill(db, seeker, createUserSkillSchema.parse({ skillSlug: 'python' }));

    const matching = await makeOpportunity(poster, { requiredSkillSlugs: ['python'] });
    await publishOpportunity(db, poster, matching.id);
    const unrelated = await makeOpportunity(poster, { requiredSkillSlugs: ['kubernetes'] });
    await publishOpportunity(db, poster, unrelated.id);

    const ranked = await matchOpportunitiesFor(db, seeker);
    const ids = ranked.map((m) => m.opportunityId);
    expect(ids.indexOf(matching.id)).toBeLessThan(ids.indexOf(unrelated.id));
  });

  it('excludes a closed posting', async () => {
    const poster = await makeUser();
    const seeker = await makeUser();
    await addUserSkill(db, seeker, createUserSkillSchema.parse({ skillSlug: 'python' }));

    const posting = await makeOpportunity(poster, { requiredSkillSlugs: ['python'] });
    await publishOpportunity(db, poster, posting.id);
    expect(await matchOpportunitiesFor(db, seeker)).toContainEqual(
      expect.objectContaining({ opportunityId: posting.id }),
    );

    await closeOpportunity(db, poster, posting.id);
    expect(await matchOpportunitiesFor(db, seeker)).not.toContainEqual(
      expect.objectContaining({ opportunityId: posting.id }),
    );
  });

  it('never reads another person profile', async () => {
    const [userA, userB] = [await makeUser(), await makeUser()];
    await addUserSkill(db, userA, createUserSkillSchema.parse({ skillSlug: 'python' }));

    const matchesB = await matchOpportunitiesFor(db, userB);
    expect(matchesB.every((m) => m.matchedSkillSlugs.length === 0)).toBe(true);
  });

  it('cites the evidence behind a matched claim', async () => {
    const poster = await makeUser();
    const seeker = await makeUser();
    const claim = await addUserSkill(db, seeker, createUserSkillSchema.parse({ skillSlug: 'sql' }));

    await createEvidence(db, self(seeker), {
      subjectType: 'USER_SKILL',
      subjectId: claim.id,
      sourceType: 'DOCUMENT',
      title: 'SQL certificate',
    });

    const posting = await makeOpportunity(poster, { requiredSkillSlugs: ['sql'] });
    await publishOpportunity(db, poster, posting.id);

    const matches = await matchOpportunitiesFor(db, seeker);
    const match = matches.find((m) => m.opportunityId === posting.id);
    // A recommendation should point at the specific artefact behind a claim.
    expect(match?.evidenceRefs.length).toBeGreaterThan(0);
  });
});

describe('the match cache', () => {
  it('is optional and never the source of a read', async () => {
    const poster = await makeUser();
    const seeker = await makeUser();
    const posting = await makeOpportunity(poster, { requiredSkillSlugs: ['python'] });
    await publishOpportunity(db, poster, posting.id);

    // Reads work with an empty cache.
    expect(await matchOpportunitiesFor(db, seeker)).toHaveLength(
      (await listOpenOpportunities(db)).length,
    );

    const cached = await cacheMatchesFor(db, seeker);
    expect(cached).toBeGreaterThan(0);

    // A stale row must not be able to make an unrelated posting look matched.
    await db
      .update(opportunityMatches)
      .set({ score: 100 })
      .where(eq(opportunityMatches.opportunityId, posting.id));
    const fresh = await matchOpportunitiesFor(db, seeker);
    const match = fresh.find((m) => m.opportunityId === posting.id);
    // The seeker claims nothing, so the cache's 100 must not leak into the read path.
    expect(match?.matchedSkillSlugs).toEqual([]);
  });

  it('is readable only by the poster of that opportunity', async () => {
    // A rank says something about the candidate, and rankings of other people do not
    // belong in a shared API.
    const poster = await makeUser();
    const seeker = await makeUser();
    const posting = await makeOpportunity(poster, { requiredSkillSlugs: ['python'] });
    await publishOpportunity(db, poster, posting.id);
    await cacheMatchesFor(db, seeker);

    const stranger = await makeUser();
    await expect(matchesForOpportunity(db, stranger, posting.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(matchesForOpportunity(db, poster, posting.id)).resolves.toBeDefined();
  });

  it('recomputes idempotently rather than duplicating', async () => {
    const poster = await makeUser();
    const seeker = await makeUser();
    const posting = await makeOpportunity(poster, { requiredSkillSlugs: ['python'] });
    await publishOpportunity(db, poster, posting.id);

    await cacheMatchesFor(db, seeker);
    await cacheMatchesFor(db, seeker);

    const rows = await db
      .select()
      .from(opportunityMatches)
      .where(eq(opportunityMatches.opportunityId, posting.id));
    expect(rows.filter((row) => row.userId === seeker)).toHaveLength(1);
  });
});

describe('skill claims', () => {
  it('reads the verification status off the claim, not the taxonomy', async () => {
    const userId = await makeUser();
    const claim = await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'react' }));

    // The taxonomy entry is shared by every user; the trust belongs to this person's claim.
    expect(claim.verificationStatus).toBe('SELF_REPORTED');

    const [row] = await db.select().from(userSkills).where(eq(userSkills.id, claim.id));
    expect(row?.verificationStatus).toBe('SELF_REPORTED');
  });
});

describe('deadlines', () => {
  it('drops a posting whose application deadline has passed', async () => {
    const poster = await makeUser();
    const seeker = await makeUser();
    const posting = await makeOpportunity(poster, {
      requiredSkillSlugs: ['python'],
      applicationDeadline: new Date(Date.now() + 86_400_000).toISOString(),
    });
    await publishOpportunity(db, poster, posting.id);

    const now = new Date();
    expect(await matchOpportunitiesFor(db, seeker, now)).toContainEqual(
      expect.objectContaining({ opportunityId: posting.id }),
    );

    const later = new Date(now.getTime() + 172_800_000);
    expect(await matchOpportunitiesFor(db, seeker, later)).not.toContainEqual(
      expect.objectContaining({ opportunityId: posting.id }),
    );
  });
});

describe('opportunity rows', () => {
  it('never exposes a composite potential column', async () => {
    const poster = await makeUser();
    const row = await makeOpportunity(poster);
    expect(Object.keys(row)).not.toContain('matchScore');
    expect(Object.keys(row)).not.toContain('successProbability');
    void opportunities;
  });
});
describe('publishing tells the people it matches', () => {
  // The only fan-out on this platform. Everything about it is a judgement about how loud to
  // be: a threshold, a candidate filter, and a score that travels with the notification.

  const notes = (userId: string) => listNotifications(db, userId, { limit: 50, offset: 0 });

  it('notifies a matching candidate, with the reasons attached', async () => {
const seeker = await makeUser();
    await addUserSkill(db, seeker, createUserSkillSchema.parse({ skillSlug: 'python' }));
    await addUserSkill(db, seeker, createUserSkillSchema.parse({ skillSlug: 'postgresql' }));

    const poster = await makeUser();
    const draft = await createOpportunity(db, poster, {
      title: 'Backend engineer',
      opportunityType: 'JOB',
      description: 'Own the ingestion pipeline.',
      requiredSkillSlugs: ['python', 'postgresql'],
    });

    // A draft matches nobody publicly, so it notifies nobody.
    expect((await notes(seeker)).total).toBe(0);

    await publishOpportunity(db, poster, draft.id);

    const inbox = await notes(seeker);
    expect(inbox.total).toBe(1);
    expect(inbox.rows[0]?.key).toBe(NOTIFICATION_KEYS.OPPORTUNITY_MATCH_FOUND);
// "Matches your profile" with nothing behind it is how a platform tells somebody they
    // are a fit for something they are not. The reasons and the score travel with it, and
    // the score is a number rather than a probability.
    expect(inbox.rows[0]?.body).toMatch(/python/i);
    expect(inbox.rows[0]?.body).toMatch(/\d+\/100/);
    expect(inbox.rows[0]?.actionUrl).toContain(draft.id);
  });

  it('does not notify the poster about their own posting', async () => {
const poster = await makeUser();
    await addUserSkill(db, poster, createUserSkillSchema.parse({ skillSlug: 'python' }));
    await addUserSkill(db, poster, createUserSkillSchema.parse({ skillSlug: 'postgresql' }));

    const draft = await createOpportunity(db, poster, {
      title: 'Backend engineer',
      opportunityType: 'JOB',
      description: 'Own the ingestion pipeline.',
      requiredSkillSlugs: ['python', 'postgresql'],
    });
    await publishOpportunity(db, poster, draft.id);

    expect((await notes(poster)).total).toBe(0);
  });

  it('stays quiet for a posting the candidate barely overlaps', async () => {
    const seeker = await makeUser();
    // Claims one of two required skills. Real overlap, nowhere near enough to interrupt for.
    await addUserSkill(db, seeker, createUserSkillSchema.parse({ skillSlug: 'python' }));

    const poster = await makeUser();
    const draft = await createOpportunity(db, poster, {
      title: 'Infrastructure lead',
      opportunityType: 'JOB',
      description: 'Run the cluster.',
      requiredSkillSlugs: ['python', 'kubernetes', 'docker', 'postgresql'],
    });
    await publishOpportunity(db, poster, draft.id);

    expect((await notes(seeker)).total).toBe(0);
  });

  it('does not fan out for a remote posting with no required skills', async () => {
    const seeker = await makeUser();
    await addUserSkill(db, seeker, createUserSkillSchema.parse({ skillSlug: 'python' }));

    const poster = await makeUser();
    const draft = await createOpportunity(db, poster, {
      title: 'Generalist',
      opportunityType: 'JOB',
      description: 'Whatever is needed.',
      isRemote: true,
    });
    await publishOpportunity(db, poster, draft.id);

    // There is no cheap way to narrow the audience for a posting that matches on nothing,
    // so the honest thing is to say nothing rather than email the whole user base.
    expect((await notes(seeker)).total).toBe(0);
  });

  it('tells a candidate once even if the posting is republished', async () => {
const seeker = await makeUser();
    await addUserSkill(db, seeker, createUserSkillSchema.parse({ skillSlug: 'python' }));
    await addUserSkill(db, seeker, createUserSkillSchema.parse({ skillSlug: 'postgresql' }));

    const poster = await makeUser();
    const draft = await createOpportunity(db, poster, {
      title: 'Backend engineer',
      opportunityType: 'JOB',
      description: 'Own the ingestion pipeline.',
      requiredSkillSlugs: ['python', 'postgresql'],
    });
    await publishOpportunity(db, poster, draft.id);

    // Close and republish. A re-run of the fan-out must not become a second notification
    // about the same posting.
    await closeOpportunity(db, poster, draft.id);
    await publishOpportunity(db, poster, draft.id);

    expect((await notes(seeker)).total).toBe(1);
  });
});
