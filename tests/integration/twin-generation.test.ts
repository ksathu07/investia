import { beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { aiRuns, aiTwins } from '@/server/db/schema/ai';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { createProjectSchema } from '@/server/modules/projects/schemas';
import { createProject } from '@/server/modules/projects/service';
import { createEvidence } from '@/server/modules/verification/service';
import {
  generateTwin,
  getCurrentTwin,
  listTwinVersions,
} from '@/server/modules/ai-twin/service';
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
      email: `gen-${Math.random().toString(36).slice(2, 10)}@example.com`,
      password: PASSWORD,
      displayName: 'Generator',
      handle: `g${Math.random().toString(36).slice(2, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

const self = (userId: string) => ({ userId, isAdmin: false });

describe('twin generation', () => {
  it('creates version 1 for a user with no history', async () => {
    const userId = await makeUser();

    const { twin, created } = await generateTwin(db, userId);

    expect(created).toBe(true);
    expect(twin.version).toBe(1);
    expect(twin.contextHash).toHaveLength(64);
    expect(twin.evidenceCount).toBe(0);
    // No evidence means no confidence. A confident empty twin is worse than none.
    expect(twin.confidence).toBe('LOW');
  });

  it('reuses the current twin when nothing changed', async () => {
    // Idempotence is the point of `contextHash`. Without it every page view would append
    // a version and the history would become unreadable.
    const userId = await makeUser();
    const first = await generateTwin(db, userId);
    const second = await generateTwin(db, userId);

    expect(second.created).toBe(false);
    expect(second.twin.id).toBe(first.twin.id);
    expect(await listTwinVersions(db, userId)).toHaveLength(1);
  });

  it('writes a new version and supersedes the old one when data changes', async () => {
    const userId = await makeUser();
    const first = await generateTwin(db, userId);

    const project = await createProject(
      db,
      userId,
      createProjectSchema.parse({ title: 'Something Built' }),
    );
    await createEvidence(db, self(userId), {
      subjectType: 'PROJECT',
      subjectId: project.id,
      sourceType: 'PROJECT_ARTIFACT',
      title: 'Deployment log',
    });

    const second = await generateTwin(db, userId);

    expect(second.created).toBe(true);
    expect(second.twin.version).toBe(2);
    expect(second.twin.contextHash).not.toBe(first.twin.contextHash);
    expect(second.twin.evidenceCount).toBe(1);

    // Exactly one current twin, enforced by the partial unique index.
    const current = await db
      .select()
      .from(aiTwins)
      .where(eq(aiTwins.userId, userId))
      .orderBy(desc(aiTwins.version));
    expect(current).toHaveLength(2);
    expect(current.filter((row) => row.supersededAt === null)).toHaveLength(1);
    expect((await getCurrentTwin(db, userId))?.version).toBe(2);
  });

  it('keeps superseded versions readable so changes can be diffed', async () => {
    const userId = await makeUser();
    await generateTwin(db, userId);
    const project = await createProject(
      db,
      userId,
      createProjectSchema.parse({ title: 'Second Thing' }),
    );
    await createEvidence(db, self(userId), {
      subjectType: 'PROJECT',
      subjectId: project.id,
      sourceType: 'PROJECT_ARTIFACT',
      title: 'Spec',
    });
    await generateTwin(db, userId);

    const versions = await listTwinVersions(db, userId);
    expect(versions.map((row) => row.version)).toEqual([2, 1]);
    // The old row keeps its structured state rather than being overwritten in place.
    expect(versions[1]?.evidenceCount).toBe(0);
    expect(versions[0]?.evidenceCount).toBe(1);
  });

  it('generates on demand when reuse is disabled', async () => {
    const userId = await makeUser();
    await generateTwin(db, userId);

    const forced = await generateTwin(db, userId, { reuseUnchanged: false });
    expect(forced.created).toBe(true);
    expect(forced.twin.version).toBe(2);
  });

  it('marks an offline run as degraded rather than pretending a model wrote it', async () => {
    const userId = await makeUser();
    const project = await createProject(
      db,
      userId,
      createProjectSchema.parse({ title: 'Grounded Work' }),
    );
    await createEvidence(db, self(userId), {
      subjectType: 'PROJECT',
      subjectId: project.id,
      sourceType: 'PROJECT_ARTIFACT',
      title: 'Deployment log',
    });

    const { twin } = await generateTwin(db, userId);

    expect(twin.degraded).toBe(true);
    expect(twin.provider).toBe('heuristic');
    // The summary cites only evidence that resolved, so prose and refs agree.
    expect(twin.summary).toBeTruthy();
  });

  it('records every run on the telemetry ledger with its prompt version', async () => {
    const userId = await makeUser();
    await generateTwin(db, userId);

    const [run] = await db.select().from(aiRuns).where(eq(aiRuns.userId, userId));
    expect(run?.promptKey).toBe('twin.summary');
    expect(run?.promptVersion).toBe('1');
    expect(run?.status).toBe('DEGRADED');
  });

  it('does not write a run for a reused twin', async () => {
    // Otherwise "how much did this cost?" is unanswerable: page views would look like
    // AI calls that never happened.
    const userId = await makeUser();
    await generateTwin(db, userId);
    await generateTwin(db, userId);

    const runs = await db.select().from(aiRuns).where(eq(aiRuns.userId, userId));
    expect(runs).toHaveLength(1);
  });

  it('stores structured state that needs no model to explain', async () => {
    const userId = await makeUser();
    const project = await createProject(
      db,
      userId,
      createProjectSchema.parse({ title: 'Inspectable' }),
    );
    await createEvidence(db, self(userId), {
      subjectType: 'PROJECT',
      subjectId: project.id,
      sourceType: 'PROJECT_ARTIFACT',
      title: 'Artefact',
    });

    const { twin } = await generateTwin(db, userId);
    const state = twin.structuredState as {
      counts: { projects: number; evidence: number };
      verifiedRatio: number;
      derivedConfidence: string;
    };

    // Every number here is recomputable from persisted data, which is what "transparent
    // and inspectable" has to mean in practice.
    expect(state.counts.projects).toBe(1);
    expect(state.counts.evidence).toBe(1);
    expect(state.verifiedRatio).toBe(0);
    expect(state.derivedConfidence).toBe('LOW');
  });

  it('never leaves two current twins when generation repeats', async () => {
    const userId = await makeUser();
    await generateTwin(db, userId);
    await generateTwin(db, userId, { reuseUnchanged: false });
    await generateTwin(db, userId, { reuseUnchanged: false });

    const current = await db
      .select()
      .from(aiTwins)
      .where(and(eq(aiTwins.userId, userId), isNull(aiTwins.supersededAt)));
    expect(current).toHaveLength(1);
  });
});
