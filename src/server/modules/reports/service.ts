import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { messages, messageThreadParticipants } from '../../db/schema/comms';
import { users } from '../../db/schema/identity';
import { mentorProfiles } from '../../db/schema/mentorship';
import { opportunities } from '../../db/schema/opportunities';
import { projects } from '../../db/schema/projects';
import { supportCampaigns } from '../../db/schema/support';
import { evidence, reports, type ReportRow } from '../../db/schema/trust';
import { loadAuthorization } from '../../auth/policy';
import { AppError } from '../../lib/errors';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import { NOTIFICATION_KEYS } from '../notifications/keys';
import { notifyQuietly } from '../notifications/service';

/**
 * Reports.
 *
 * This is the intake a moderation system presupposes. Phase 9 built the ability to remove a
 * message; without this, the only way that ability could ever be used is if somebody already
 * knew which message to remove. A moderation surface nobody can reach is not a moderation
 * surface.
 *
 * Four rules shape it, and each one closes a way the obvious implementation would turn the
 * reporting system into an attack:
 *
 *  1. **You cannot report yourself, and you cannot report something you have not seen.**
 *     `MESSAGE` is only reportable by a participant in its thread, because otherwise the
 *     reports table becomes an oracle that confirms whether a message id exists to anybody
 *     holding a stale link.
 *  2. **The target is never told.** Nothing in this module notifies the reported party. A
 *     user who learns they were reported can only respond by changing behaviour, which is
 *     the opposite of what reporting is for. This is why there is no `report.received` key
 *     and why adding one should be treated as a product decision, not a convenience.
 *  3. **A reporter may be told the outcome; nobody else may.** The reporter sees the
 *     resolution because they are owed an answer, and that is the end of the audience.
 *  4. **One open report per reporter per target.** Otherwise a target can be buried under
 *     duplicates and a reviewer learns nothing from the count.
 *
 * `targetId` is polymorphic, so the database cannot enforce that it exists. `resolveTarget()`
 * is the substitute, and it is why target types are an enum rather than free text: a typo in
 * a string would silently create a report about a table nobody checks.
 */

export type ReportTargetType = ReportRow['targetType'];

export interface CreateReportInput {
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  description: string;
}

export async function createReport(
  db: Db,
  reporterId: string,
  input: CreateReportInput,
  meta: { requestId?: string | undefined } = {},
): Promise<ReportRow> {
  if (input.description.trim().length < 20) {
    // A three-word report gives a reviewer nothing to act on, and the cost of acting badly
    // falls on the reported party. Ask for detail rather than accepting it and ignoring it.
    throw AppError.validation('Describe what happened in a little more detail (20 characters minimum)');
  }

  const target = await resolveTarget(db, input.targetType, input.targetId);
  if (!target.exists) throw AppError.notFound(input.targetType.toLowerCase());
  if (target.ownerId === reporterId) {
    throw AppError.validation('You cannot report something you posted yourself');
  }

  if (input.targetType === 'MESSAGE') {
    await assertSawMessage(db, reporterId, input.targetId);
  }

  // One open report per reporter per target. Returning the existing one rather than 409 keeps
  // a double submit from looking like a failure to the person who pressed the button.
  const [existing] = await db
    .select()
    .from(reports)
    .where(
      and(
        eq(reports.reporterId, reporterId),
        eq(reports.targetType, input.targetType),
        eq(reports.targetId, input.targetId),
        inArray(reports.status, ['OPEN', 'REVIEWING']),
      ),
    )
    .limit(1);
  if (existing) return existing;

  const [row] = await db
    .insert(reports)
    .values({
      reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason.trim().slice(0, 64),
      description: input.description.trim(),
      status: 'OPEN',
    })
    .returning();

  if (!row) throw AppError.internal('Failed to file report');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.REPORT_FILED,
    actorId: reporterId,
    requestId: meta.requestId,
    targetType: 'REPORT',
    targetId: row.id,
    metadata: { targetType: input.targetType, targetId: input.targetId, reason: row.reason },
  });

  return row;
}

export type ReportOutcome = 'RESOLVED' | 'DISMISSED';

export interface ResolveReportInput {
  outcome: ReportOutcome;
  /** Required either way. A report closed without an answer is not a resolution. */
  resolution: string;
  requestId?: string | undefined;
}

/**
 * Close a report.
 *
 * Both outcomes require a resolution, and `DISMISSED` means "we looked and it was fine" —
 * which is information the reporter is entitled to, and which is different from silence. A
 * reporter left with no answer concludes the report was ignored, and stops reporting.
 *
 * The capability is checked here as well as on the route. Authority to resolve a report is
 * not derived from the report, so this is exactly the case where a route-only guard is one
 * import away from being bypassed.
 */
export async function resolveReport(
  db: Db,
  actorUserId: string,
  reportId: string,
  input: ResolveReportInput,
): Promise<ReportRow> {
  const { capabilities, superuser } = await loadAuthorization(db, actorUserId);
  if (!superuser && !capabilities.has('reports:manage')) {
    throw AppError.forbidden('Resolving a report requires the reports:manage capability');
  }

  const report = await getReport(db, reportId);
  if (report.status === 'RESOLVED' || report.status === 'DISMISSED') {
    throw AppError.conflict(`This report is already ${report.status.toLowerCase()}`);
  }

  if (input.resolution.trim().length === 0) {
    throw AppError.validation('A report cannot be closed without saying what was decided');
  }

  const [row] = await db
    .update(reports)
    .set({
      status: input.outcome,
      resolution: input.resolution.trim(),
      resolvedAt: new Date(),
      resolvedBy: actorUserId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reports.id, reportId),
        // Guard the state in the query, so two reviewers racing on the same report produce
        // one resolution and one conflict rather than two contradictory ones.
        inArray(reports.status, ['OPEN', 'REVIEWING']),
      ),
    )
    .returning();

  if (!row) throw AppError.conflict('This report was resolved by somebody else first');

  // The reporter is told. The reported party is not — see rule 2 at the top of this file.
  await notifyQuietly(db, {
    userId: report.reporterId,
    key: NOTIFICATION_KEYS.REPORT_RESOLVED,
    title: input.outcome === 'RESOLVED' ? 'Your report was acted on' : 'Your report was reviewed',
    body: input.resolution.trim(),
    actionUrl: `/reports/${report.id}`,
    subjectType: 'REPORT',
    subjectId: report.id,
    dedupeKey: `report.resolved:${report.id}`,
  });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.REPORT_RESOLVED,
    actorId: actorUserId,
    requestId: input.requestId,
    targetType: 'REPORT',
    targetId: report.id,
    metadata: { outcome: input.outcome },
    diff: { status: { from: report.status, to: input.outcome } },
  });

  return row;
}

/**
 * The moderation queue.
 *
 * Oldest first, unresolved only by default. A queue sorted newest-first buries the oldest
 * report, and the oldest report is the one whose reporter has been waiting longest.
 */
export async function listReports(
  db: Db,
  query: { status?: ReportRow['status'][]; limit: number; offset: number } = {
    limit: 50,
    offset: 0,
  },
) {
  const filters = [];
  if (query.status && query.status.length > 0) filters.push(inArray(reports.status, query.status));

  const where = filters.length > 0 ? and(...filters) : undefined;
  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(reports)
      .where(where)
      .orderBy(asc(reports.createdAt))
      .limit(query.limit)
      .offset(query.offset),
    db.select({ count: sql<number>`count(*)` }).from(reports).where(where),
  ]);

  return { rows, total: Number(totals[0]?.count ?? 0) };
}

export async function getReport(db: Db, reportId: string): Promise<ReportRow> {
  const [row] = await db.select().from(reports).where(eq(reports.id, reportId)).limit(1);
  if (!row) throw AppError.notFound('Report');
  return row;
}

/**
 * A report as its reporter sees it.
 *
 * Scoped to the reporter, so this is the only read a non-reviewer gets. Resolution text is
 * included; the reporter's own description is of course theirs.
 */
export async function getReportForReporter(
  db: Db,
  reporterId: string,
  reportId: string,
): Promise<ReportRow> {
  const [row] = await db
    .select()
    .from(reports)
    .where(and(eq(reports.id, reportId), eq(reports.reporterId, reporterId)))
    .limit(1);
  // Not `forbidden`: a stranger must not learn this report exists.
  if (!row) throw AppError.notFound('Report');
  return row;
}

/** Reports this person filed, newest first. */
export async function listReportsByReporter(db: Db, reporterId: string, limit = 50) {
  return db
    .select()
    .from(reports)
    .where(eq(reports.reporterId, reporterId))
    .orderBy(desc(reports.createdAt))
    .limit(limit);
}

/**
 * Resolve a polymorphic target to "does it exist, and who made it".
 *
 * One switch rather than a table of table objects, because this is the only place that needs
 * to know the mapping and a switch is the version the compiler can check. `ownerId` is null
 * for the target types where "who made this" is not a meaningful question — `EVIDENCE`
 * belongs to a user but describes something else, so refusing to let somebody report their
 * own evidence would block a legitimate report about a document somebody else attached.
 *
 * The database cannot enforce a polymorphic foreign key, which is why this exists at all.
 */
async function resolveTarget(
  db: Db,
  targetType: ReportTargetType,
  targetId: string,
): Promise<{ exists: boolean; ownerId: string | null }> {
  switch (targetType) {
    case 'USER': {
      const [row] = await db.select({ id: users.id }).from(users).where(eq(users.id, targetId)).limit(1);
      return { exists: Boolean(row), ownerId: null };
    }
    case 'PROJECT': {
      const [row] = await db
        .select({ id: projects.id, ownerId: projects.ownerId })
        .from(projects)
        .where(eq(projects.id, targetId))
        .limit(1);
      return { exists: Boolean(row), ownerId: row?.ownerId ?? null };
    }
    case 'OPPORTUNITY': {
      const [row] = await db
        .select({ id: opportunities.id, ownerId: opportunities.postedBy })
        .from(opportunities)
        .where(eq(opportunities.id, targetId))
        .limit(1);
      return { exists: Boolean(row), ownerId: row?.ownerId ?? null };
    }
    case 'SUPPORT_CAMPAIGN': {
      const [row] = await db
        .select({ id: supportCampaigns.id, ownerId: supportCampaigns.ownerId })
        .from(supportCampaigns)
        .where(eq(supportCampaigns.id, targetId))
        .limit(1);
      return { exists: Boolean(row), ownerId: row?.ownerId ?? null };
    }
    case 'MENTOR_PROFILE': {
      const [row] = await db
        .select({ id: mentorProfiles.id, ownerId: mentorProfiles.userId })
        .from(mentorProfiles)
        .where(eq(mentorProfiles.id, targetId))
        .limit(1);
      return { exists: Boolean(row), ownerId: row?.ownerId ?? null };
    }
    case 'EVIDENCE': {
      const [row] = await db
        .select({ id: evidence.id })
        .from(evidence)
        .where(eq(evidence.id, targetId))
        .limit(1);
      return { exists: Boolean(row), ownerId: null };
    }
    case 'MESSAGE': {
      const [row] = await db
        .select({ id: messages.id, ownerId: messages.senderId })
        .from(messages)
        .where(eq(messages.id, targetId))
        .limit(1);
      return { exists: Boolean(row), ownerId: row?.ownerId ?? null };
    }
  }
}

/**
 * A message can only be reported by somebody who was in its thread.
 *
 * Without this, holding a message id is enough to use the reports table as an existence
 * oracle — and the `MESSAGE` report path is the only one whose target a reporter cannot
 * normally read. It also reflects the reality: you report a message because you saw it.
 */
async function assertSawMessage(db: Db, reporterId: string, messageId: string): Promise<void> {
  const [row] = await db
    .select({ threadId: messages.threadId })
    .from(messages)
    .where(eq(messages.id, messageId))
    .limit(1);
  if (!row) throw AppError.notFound('Message');

  const [participant] = await db
    .select({ userId: messageThreadParticipants.userId })
    .from(messageThreadParticipants)
    .where(
      and(
        eq(messageThreadParticipants.threadId, row.threadId),
        eq(messageThreadParticipants.userId, reporterId),
      ),
    )
    .limit(1);

  if (!participant) {
    throw AppError.notFound('Message');
  }
}