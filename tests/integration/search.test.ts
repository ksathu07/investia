import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Db } from '@/server/db/client';
import { profilePrivacy } from '@/server/db/schema/identity';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { updateProfile } from '@/server/modules/profile/service';
import { saveSectionVisibility } from '@/server/modules/profile/privacy';
import { createProject } from '@/server/modules/projects/service';
import { addUserSkill } from '@/server/modules/skills/service';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { createOpportunity, publishOpportunity } from '@/server/modules/opportunities/service';
import { buildTsquery, search } from '@/server/modules/search/service';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

let db: Db;
const PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
  await seedReferenceData(db);
});

async function makeUser(displayName = 'Search Tester'): Promise<string> {
  const result = await register(
    db,
    registerSchema.parse({
      email: `srch-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName,
      handle: `s${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

const query = (q: string, extra: Record<string, unknown> = {}) => ({
  q,
  limit: 20,
  offset: 0,
  ...extra,
});

describe('finding people', () => {
  it('matches a headline and says why', async () => {
    const userId = await makeUser('Ada Winterbourne');
    await updateProfile(db, userId, { headline: 'Accessibility engineer for civic data' });

    const { results } = await search(db, query('accessibility'));
    const person = results.find((r) => r.type === 'person' && r.userId === userId);

    expect(person).toBeDefined();
    // A result nobody can interrogate is a rumour.
    expect(person?.reason).toMatch(/headline and name match/i);
  });

  it('reports the trust level rather than hiding the person', async () => {
    const userId = await makeUser('Grace Exemplar');
    await updateProfile(db, userId, { headline: 'Distributed systems researcher' });
    await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: 'python' }));

    const { results, limits } = await search(db, query('distributed systems'));
    const person = results.find((r) => r.type === 'person' && r.userId === userId);

    expect(person).toBeDefined();
    // Unverified work is shown and labelled. It is not filtered away.
    expect(person?.reason).toMatch(/self.reported/i);
    expect(limits.join(' ')).toMatch(/never hidden from search/i);
  });

  it('does not expose what the owner has hidden', async () => {
    const userId = await makeUser('Hidden Person');
    await updateProfile(db, userId, { headline: 'Secret research on quantum finance' });
    await saveSectionVisibility(db, userId, [{ section: 'IDENTITY', visibility: 'PRIVATE' }]);

    const { results } = await search(db, query('quantum'));
    // Not merely blanked — absent. There is no version of this query that returns the row
    // and then drops it, because the filter is in the SQL.
    expect(results.some((r) => r.type === 'person' && r.userId === userId)).toBe(false);
  });

  it('returns only the sections that are public by default', async () => {
    const userId = await makeUser('Projection Check');
    await updateProfile(db, userId, { headline: 'Unique searchable phrase here' });

    const { results } = await search(db, query('unique searchable'));
    const person = results.find((r) => r.type === 'person' && r.userId === userId);

    // `bio`, `currentFocus` and `interests` are not in the projection at all.
    expect(person).toBeDefined();
    expect(Object.keys(person ?? {}).sort()).toEqual(
      ['displayName', 'handle', 'headline', 'location', 'matchedSkills', 'reason', 'topVerificationStatus', 'type', 'userId'].sort(),
    );
  });
});

describe('finding things', () => {
  it('finds a public project and says how far it has been checked', async () => {
    const ownerId = await makeUser('Project Owner');
    const project = await createProject(db, ownerId, {
      title: 'Accessible double-entry ledger',
      summary: 'An audit-friendly ledger with screen-reader semantics.',
      status: 'IN_PROGRESS',
      isPublic: true,
      technologies: [],
      tags: [],
      complexityLevel: 3,
    });

    const { results } = await search(db, query('double-entry ledger'));
    const found = results.find((r) => r.type === 'project' && r.id === project.id);

    expect(found).toBeDefined();
    expect(found?.reason).toMatch(/self.reported/i);
  });

  it('does not find a private project', async () => {
    const ownerId = await makeUser('Private Owner');
    const project = await createProject(db, ownerId, {
      title: 'Confidential zebra initiative',
      summary: 'Secret plans for a zebra.',
      status: 'IN_PROGRESS',
      isPublic: false,
      technologies: [],
      tags: [],
      complexityLevel: 3,
    });

    const { results } = await search(db, query('zebra'));
    expect(results.some((r) => r.type === 'project' && r.id === project.id)).toBe(false);
  });

  it('finds an open opportunity and repeats the poster requirement, not an assessment', async () => {
    const posterId = await makeUser('Opportunity Poster');
    const draft = await createOpportunity(db, posterId, {
      title: 'Platform engineer wanted',
      opportunityType: 'JOB',
      description: 'Own the ingestion platform.',
      summary: 'Work on a real data platform.',
      requiredSkillSlugs: ['python'],
      minVerificationLevel: 'MENTOR_VERIFIED',
    });
    await publishOpportunity(db, posterId, draft.id);

    const { results } = await search(db, query('ingestion platform'));
    const found = results.find((r) => r.type === 'opportunity' && r.id === draft.id);

    expect(found).toBeDefined();
    // The stated requirement is reported as the poster's requirement. It is never turned
    // into a claim about whether the reader is good enough.
    expect(found?.reason).toMatch(/poster's requirement, not an assessment/i);
  });

  it('does not find a draft opportunity', async () => {
    const posterId = await makeUser('Draft Poster');
    await createOpportunity(db, posterId, {
      title: 'Unlisted unicorn role',
      opportunityType: 'JOB',
      description: 'A role nobody should see yet.',
      requiredSkillSlugs: ['python'],
    });

    const { results } = await search(db, query('unicorn'));
    expect(results.some((r) => r.type === 'opportunity')).toBe(false);
  });

  it('finds skills by prefix', async () => {
    const { results } = await search(db, query('data sci'));
    const slugs = results.filter((r) => r.type === 'skill').map((r) => (r as { slug: string }).slug);
    expect(slugs).toContain('data-science');
  });
});

describe('the query itself', () => {
  it('matches an unfinished word', () => {
    // `websearch_to_tsquery` lexes `:*` away, so the first attempt at this returned an exact
    // match and silently found nothing. The prefix operator is constructed, not hoped for.
    expect(buildTsquery('engine')).toBe('engine:*');
    expect(buildTsquery('double entry')).toBe('double & entry:*');
  });

  it('strips the punctuation a human actually types', () => {
    // A search box that 500s on `C++` is not a search box.
    expect(buildTsquery('C++')).toBe('c:*');
    expect(buildTsquery('"exact phrase"')).toBe('exact & phrase:*');
    expect(buildTsquery('&&&')).toBe('');
  });

  it('finds a word the user had not finished typing', async () => {
    const ownerId = await makeUser('Partial Query User');
    await updateProfile(db, ownerId, { headline: 'engineering lead, payments' });

    // "engineer" is a prefix of "engineering" in the headline.
    const { results } = await search(db, query('engineer'));
    expect(results.some((r) => r.type === 'person' && r.userId === ownerId)).toBe(true);
  });

  it('does not blow up on punctuation a human actually types', async () => {
    // `to_tsquery` throws on these. A search box that 500s on C++ is not a search box.
    for (const term of ['C++', '"exact phrase"', 'python -django', 'a & b']) {
      await expect(search(db, query(term))).resolves.toBeTruthy();
    }
  });

  it('refuses a query too short to be one', async () => {
    await expect(search(db, query('a'))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('honours the type filter', async () => {
    const ownerId = await makeUser('Filtered Owner');
    await updateProfile(db, ownerId, { headline: 'filterable distinctive word' });
    await createProject(db, ownerId, {
      title: 'filterable distinctive project',
      summary: 'Distinctive.',
      status: 'IN_PROGRESS',
      isPublic: true,
      technologies: [],
      tags: [],
      complexityLevel: 3,
    });

    const onlyProjects = await search(db, query('filterable distinctive', { types: ['projects'] }));
    expect(onlyProjects.results.some((r) => r.type === 'project')).toBe(true);
    expect(onlyProjects.results.some((r) => r.type === 'person')).toBe(false);
  });

  it('caps the query length rather than passing it through', async () => {
    const { interpretedAs } = await search(db, query('x'.repeat(5_000)));
    expect(interpretedAs.length).toBeLessThanOrEqual(210);
  });

  it('says what it cannot do instead of quietly returning nothing', async () => {
    const { limits } = await search(db, query('python'));
    // A misspelled query returning nothing is a silent failure unless somebody says why.
    expect(limits.join(' ')).toMatch(/fuzzy matching is not available/i);
  });
});

describe('search never becomes a leaderboard', () => {
  it('has no composite potential ordering', async () => {
    const userId = await makeUser('Ranked Person');
    await updateProfile(db, userId, { headline: 'ranking subject test' });

    const { results } = await search(db, query('ranking subject'));
    const person = results.find((r) => r.type === 'person' && r.userId === userId);

    // Nothing that reads as a verdict about a person.
    expect(Object.keys(person ?? {}).some((k) => /score|potential|rank|percentile|rating/i.test(k))).toBe(
      false,
    );
  });

  it('never exposes another user own visibility settings', async () => {
    const userId = await makeUser('Privacy Owner');
    await updateProfile(db, userId, { headline: 'privacy owner subject' });
    await db.insert(profilePrivacy).values({
      userId,
      section: 'CONTACT',
      visibility: 'PRIVATE',
    });

    const { results } = await search(db, query('privacy owner subject'));
    const person = results.find((r) => r.type === 'person' && r.userId === userId);
    // The searcher learns that this person exists and what they do, never how they have
    // configured their privacy.
    expect(Object.keys(person ?? {}).some((k) => /visib|privacy/i.test(k))).toBe(false);
  });
});