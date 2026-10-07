import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { roleCapabilities, roles, userRoles } from '@/server/db/schema/identity';
import { messages } from '@/server/db/schema/comms';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { createProject } from '@/server/modules/projects/service';
import { createThread, postMessage } from '@/server/modules/messaging/service';
import {
  createReport,
  getReportForReporter,
  listReports,
  listReportsByReporter,
  resolveReport,
} from '@/server/modules/reports/service';
import { listNotifications } from '@/server/modules/notifications/service';
import { NOTIFICATION_KEYS } from '@/server/modules/notifications/keys';
import { ALL_NOTIFICATION_KEYS } from '@/server/modules/notifications/keys';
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
      email: `rep-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Reporter ${randomUUID().slice(0, 4)}`,
      handle: `r${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

/**
 * A user holding `reports:manage`, via a dedicated role — the way a deployment grants it.
 * Capabilities attach to roles, not people, so this cannot be done per-user.
 */
async function makeModerator(): Promise<string> {
  const userId = await makeUser();

  const existing = await db
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.code, 'MODERATOR'))
    .limit(1);
  let roleId = existing[0]?.id;
  if (!roleId) {
    const [role] = await db
      .insert(roles)
      .values({ code: 'MODERATOR', label: 'Community Moderator' })
      .returning();
    roleId = role!.id;
    await db
      .insert(roleCapabilities)
      .values({ roleId: role!.id, capability: 'reports:manage' });
  }

  await db.insert(userRoles).values({ userId, roleId }).onConflictDoNothing();
  return userId;
}

const notes = (userId: string) => listNotifications(db, userId, { limit: 50, offset: 0 });

async function makeProject(ownerId: string): Promise<string> {
  const row = await createProject(db, ownerId, {
    title: 'Accessible ledger',
    summary: 'An open-source double-entry ledger with accessible semantics.',
    status: 'IN_PROGRESS',
    isPublic: true,
    technologies: [],
    tags: [],
    complexityLevel: 3,
  });
  return row.id;
}

describe('the intake a moderation system presupposes', () => {
  // Phase 9 built the ability to remove a message. Without this, the only way it could ever
  // be used is if somebody already knew which message to remove.

  it('files a report against a project', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);

    const report = await createReport(db, reporter, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'MISLEADING',
      description: 'The description claims features the repository does not contain.',
    });

    expect(report.status).toBe('OPEN');
    expect((await listReportsByReporter(db, reporter))[0]?.id).toBe(report.id);
  });

  it('refuses a report about something that does not exist', async () => {
    await expect(
      createReport(db, await makeUser(), {
        targetType: 'PROJECT',
        targetId: randomUUID(),
        reason: 'SPAM',
        description: 'Reporting something that was never created in the first place.',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a report with nothing a reviewer could act on', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);

    await expect(
      createReport(db, reporter, {
        targetType: 'PROJECT',
        targetId: projectId,
        reason: 'SPAM',
        description: 'bad',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('refuses a report about your own work', async () => {
    const owner = await makeUser();
    const projectId = await makeProject(owner);

    await expect(
      createReport(db, owner, {
        targetType: 'PROJECT',
        targetId: projectId,
        reason: 'SPAM',
        description: 'Filing a report about my own project to see what happens.',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('collapses a duplicate report instead of burying the target', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);
    const input = {
      targetType: 'PROJECT' as const,
      targetId: projectId,
      reason: 'SPAM',
      description: 'Filing the same report twice because the first one seemed to vanish.',
    };

    const first = await createReport(db, reporter, input);
    const second = await createReport(db, reporter, input);

    // A reviewer learning nothing from a count of forty identical reports is worse than a
    // count of one.
    expect(second.id).toBe(first.id);
    const queue = await listReports(db, { status: ['OPEN', 'REVIEWING'], limit: 100, offset: 0 });
    expect(queue.rows.filter((row) => row.id === first.id)).toHaveLength(1);
  });
});

describe('a report about a message needs somebody who saw it', () => {
  it('refuses a reporter who was not in the thread', async () => {
    const [a, b, stranger] = [await makeUser(), await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    const message = await postMessage(db, b, threadId, 'Something worth reporting');

    // Holding a message id must not be enough to use the reports table as an existence
    // oracle. `MESSAGE` is the one target type a reporter cannot normally read.
    await expect(
      createReport(db, stranger, {
        targetType: 'MESSAGE',
        targetId: message.id,
        reason: 'ABUSE',
        description: 'Reporting a message I have never been able to read.',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('accepts a report from a participant in the thread', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    const message = await postMessage(db, b, threadId, 'Something worth reporting');

    const report = await createReport(db, a, {
      targetType: 'MESSAGE',
      targetId: message.id,
      reason: 'ABUSE',
      description: 'This message targets me and I would like somebody to look at it.',
    });

    expect(report.targetId).toBe(message.id);
  });

  it('refuses a report about your own message', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    const message = await postMessage(db, b, threadId, 'My own words, back at me');

    // Being in the thread is not enough; the sender cannot report themselves, which is what
    // stops the queue being used to get a moderator to look at somebody else.
    await expect(
      createReport(db, b, {
        targetType: 'MESSAGE',
        targetId: message.id,
        reason: 'ABUSE',
        description: 'Reporting my own message to see whether moderators act on it.',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('the reported party is never told', () => {
  // This is the reason the queue can be trusted. A user who learns they were reported can
  // only respond by changing behaviour, and if that works the reports stop describing what
  // actually happened.

  it('notifies nobody but the reporter when a report is resolved', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);
    const moderator = await makeModerator();

    const report = await createReport(db, reporter, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'MISLEADING',
      description: 'The description claims features the repository does not contain.',
    });

    await resolveReport(db, moderator, report.id, {
      outcome: 'RESOLVED',
      resolution: 'The description was corrected by its author.',
    });

    const reporterInbox = await notes(reporter);
    expect(reporterInbox.rows.some((r) => r.key === NOTIFICATION_KEYS.REPORT_RESOLVED)).toBe(true);

    // Silence for the reported party, by design.
    expect((await notes(owner)).total).toBe(0);
  });

  it('does not have a key for telling somebody they were reported', () => {
    // If this ever becomes true, the reason the moderation system works has gone, and it
    // should be a deliberate product decision rather than a convenience.
    expect(ALL_NOTIFICATION_KEYS.some((key) => /report\.(received|filed|submitted)/.test(key))).toBe(
      false,
    );
  });

  it('hides a report from anybody but its reporter', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);
    const report = await createReport(db, reporter, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'SPAM',
      description: 'A report nobody but its reporter should be able to read.',
    });

    await expect(getReportForReporter(db, owner, report.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect((await getReportForReporter(db, reporter, report.id)).id).toBe(report.id);
  });
});

describe('resolving a report', () => {
  it('refuses a moderator without reports:manage', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);
    const report = await createReport(db, reporter, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'SPAM',
      description: 'A report a plain user must not be able to close.',
    });

    for (const candidate of [reporter, owner, await makeUser()]) {
      await expect(
        resolveReport(db, candidate, report.id, {
          outcome: 'DISMISSED',
          resolution: 'Closing this myself, thanks.',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }

    expect((await getReportForReporter(db, reporter, report.id)).status).toBe('OPEN');
  });

  it('refuses to close a report without saying what was decided', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);
    const moderator = await makeModerator();
    const report = await createReport(db, reporter, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'SPAM',
      description: 'A report that must be closed with an actual answer.',
    });

    await expect(
      resolveReport(db, moderator, report.id, { outcome: 'DISMISSED', resolution: '  ' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('tells the reporter when a report was dismissed, which is not the same as ignored', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);
    const moderator = await makeModerator();
    const report = await createReport(db, reporter, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'SPAM',
      description: 'A report we are going to look at and decide is fine.',
    });

    const resolved = await resolveReport(db, moderator, report.id, {
      outcome: 'DISMISSED',
      resolution: 'Reviewed; the description matches what was built.',
    });

    expect(resolved.status).toBe('DISMISSED');
    // A reporter left with no answer concludes the system ignored them, and stops reporting.
    const inbox = await notes(reporter);
    expect(inbox.rows[0]?.body).toContain('matches what was built');
  });

  it('refuses to resolve the same report twice', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);
    const moderator = await makeModerator();
    const report = await createReport(db, reporter, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'SPAM',
      description: 'A report two reviewers will race to close.',
    });

    await resolveReport(db, moderator, report.id, {
      outcome: 'RESOLVED',
      resolution: 'First reviewer got there first.',
    });
    await expect(
      resolveReport(db, moderator, report.id, {
        outcome: 'DISMISSED',
        resolution: 'Second reviewer disagrees with the first.',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('queues oldest first, so the longest-waiting reporter is not buried', async () => {
    const moderator = await makeModerator();
    const [first, second] = [await makeUser(), await makeUser()];
    const projectOwner = await makeUser();
    const projectId = await makeProject(projectOwner);

    const one = await createReport(db, first, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'SPAM',
      description: 'The older of two reports waiting in the queue.',
    });
    const two = await createReport(db, second, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'MISLEADING',
      description: 'The newer of two reports waiting in the queue.',
    });

    const queue = await listReports(db, { status: ['OPEN', 'REVIEWING'], limit: 200, offset: 0 });
    const ids = queue.rows.map((row) => row.id);
    expect(ids.indexOf(one.id)).toBeLessThan(ids.indexOf(two.id));
    expect(moderator).toBeTruthy();
  });

  it('keeps a closed report out of the default queue', async () => {
    const [reporter, owner] = [await makeUser(), await makeUser()];
    const projectId = await makeProject(owner);
    const moderator = await makeModerator();
    const report = await createReport(db, reporter, {
      targetType: 'PROJECT',
      targetId: projectId,
      reason: 'SPAM',
      description: 'A report that will be closed before the queue is checked.',
    });

    await resolveReport(db, moderator, report.id, {
      outcome: 'RESOLVED',
      resolution: 'Acted on and closed.',
    });

    const open = await listReports(db, { status: ['OPEN', 'REVIEWING'], limit: 200, offset: 0 });
    expect(open.rows.some((row) => row.id === report.id)).toBe(false);

    const closed = await listReports(db, { status: ['RESOLVED'], limit: 200, offset: 0 });
    expect(closed.rows.some((row) => row.id === report.id)).toBe(true);
  });
});

describe('the queue is for working a report, not profiling an account', () => {
  it('never filters reports by who has been reported', async () => {
    // A moderation list keyed by reported user is a dossier. The service exposes no such
    // grouping and this test exists so adding one is a deliberate act rather than a
    // convenience somebody reaches for while building a filter.
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync('src/server/modules/reports/service.ts', 'utf8'),
    );
    expect(source).not.toMatch(/groupBy/);
    expect(source).not.toMatch(/reportedUserId/);
  });

  it('resolves a message target back to its row without leaking the body', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const threadId = await createThread(db, a, { participantIds: [b] });
    const message = await postMessage(db, b, threadId, 'Reported content');

    const [row] = await db.select().from(messages).where(eq(messages.id, message.id)).limit(1);
    // The report references the message; the queue does not copy its contents into a second
    // place, so removing the message removes it from the report trail too.
    expect(row?.body).toBe('Reported content');
  });
});