import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { profilePrivacy, users } from '@/server/db/schema/identity';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { loadPublicProfile } from '@/server/modules/profile/public-read-model';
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
      email: `priv-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Private ${randomUUID().slice(0, 4)}`,
      handle: `p${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

async function handleOf(userId: string): Promise<string> {
  const [row] = await db.select({ handle: users.handle }).from(users).where(eq(users.id, userId)).limit(1);
  return row!.handle;
}

describe('the public read model has one implementation', () => {
  // The profile *page* and the profile *API* both decide what a stranger may see. When that
  // logic lived in the route, there were two copies the moment the page needed it — and the
  // looser copy is the one that ships.

  it('is used by both the page and the route', async () => {
    const fs = await import('node:fs');
    const route = fs.readFileSync('src/app/api/profiles/[handle]/route.ts', 'utf8');
    const page = fs.readFileSync('src/app/u/[handle]/page.tsx', 'utf8');

    expect(route).toContain('loadPublicProfile');
    expect(page).toContain('loadPublicProfile');
    // Neither is allowed to rebuild the payload itself.
    expect(route).not.toContain('visibleSectionsFor');
    expect(page).not.toContain('visibleSectionsFor');
  });

it('omits a hidden section rather than sending it and letting the client hide it', async () => {
    const [owner, stranger] = [await makeUser(), await makeUser()];
    await db
      .insert(profilePrivacy)
      .values([
        { userId: owner, section: 'EXPERIENCE', visibility: 'PRIVATE' },
        { userId: owner, section: 'IDENTITY', visibility: 'PRIVATE' },
      ])
      .onConflictDoNothing();

    const asStranger = await loadPublicProfile(db, await handleOf(owner), {
      userId: stranger,
      isAdmin: false,
    });

    // Absent, not null. A payload containing private data plus a UI that declines to render
    // it is not privacy — it is privacy with the data still in the response.
    expect(asStranger.visibleSections).not.toContain('EXPERIENCE');
    expect(asStranger.visibleSections).not.toContain('IDENTITY');
    expect(asStranger).not.toHaveProperty('experiences');
    expect(asStranger).not.toHaveProperty('identity');
    expect(asStranger).not.toHaveProperty('links');
  });

  it('shows the owner everything, because they have to be able to review their own profile', async () => {
    const owner = await makeUser();
    await db
      .insert(profilePrivacy)
      .values({ userId: owner, section: 'EXPERIENCE', visibility: 'PRIVATE' })
      .onConflictDoNothing();

    const asSelf = await loadPublicProfile(db, await handleOf(owner), {
      userId: owner,
      isAdmin: false,
    });
    expect(asSelf.visibleSections).toContain('EXPERIENCE');
  });

  it('shows an administrator everything, for moderation', async () => {
    const owner = await makeUser();
    const admin = await makeUser();
    await db
      .insert(profilePrivacy)
      .values({ userId: owner, section: 'SKILLS', visibility: 'PRIVATE' })
      .onConflictDoNothing();

    const asAdmin = await loadPublicProfile(db, await handleOf(owner), {
      userId: admin,
      isAdmin: true,
    });
    expect(asAdmin.visibleSections).toContain('SKILLS');
  });

  it('tells the caller what is visible, so the UI can show it rather than guess', async () => {
    const owner = await makeUser();
    const payload = await loadPublicProfile(db, await handleOf(owner), {
      userId: null,
      isAdmin: false,
    });
    // The page names the private sections instead of leaving a stranger to wonder whether
    // the site is broken.
    expect(Array.isArray(payload.visibleSections)).toBe(true);
    expect(payload.visibleSections).toContain('SKILLS');
  });
});
