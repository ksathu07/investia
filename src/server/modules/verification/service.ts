import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client';
import {
  evidence,
  moderationActions,
  verificationRecords,
  verificationSubmissions,
} from '../../db/schema/trust';
import { documents } from '../../db/schema/documents';
import { projects, projectMilestones, projectMembers } from '../../db/schema/projects';
import { userSkills } from '../../db/schema/skills';
import {
  achievements,
  assessments,
  certifications,
  education,
  experiences,
  goals,
  learningActivities,
} from '../../db/schema/profile-content';
import { AppError } from '../../lib/errors';
import { offsetOf } from '../../lib/pagination';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import { NOTIFICATION_KEYS } from '../notifications/keys';
import { notifyQuietly } from '../notifications/service';
import { recomputeUserSkillEvidence } from '../skills/service';
import {
  checkMethodAuthority,
  checkMethodGrants,
  deriveEvidenceTrust,
  deriveTrust,
  isThirdPartyVerified,
  methodsForRoles,
  GENERAL_REVIEWER_METHODS,
  type LedgerEntry,
  type TrustStatus,
  type VerificationMethod,
} from './status';
import type { VerificationStatus } from './status';
import type { RoleCode } from '../../auth/capabilities';
import type {
  ClaimTrustView,
  CreateEvidenceInput,
  DecideVerificationInput,
  ListEvidenceQuery,
  ListSubmissionsQuery,
  SubmitVerificationInput,
} from './schemas';

/**
 * Evidence + verification service.
 *
 * The properties that make this trustworthy:
 *
 *  1. **Subject ownership is checked in code.** `evidence` is polymorphic
 *     (`subject_type` + `subject_id`), so the database *cannot* enforce that the
 *     subject exists or belongs to the author. Every write therefore resolves the
 *     subject through an explicit ownership query first. This is the single most
 *     important check in the module.
 *  2. **Trust is derived, never assigned.** No write path accepts a status. The
 *     denormalised `verification_status` column on a claim is recomputed from the
 *     ledger by `refreshClaimTrust()` and is treated as a cache.
 *  3. **Revocation is possible.** Approvals can be revoked, and the derived level
 *     falls back automatically — which is why the ladder is computed rather than
 *     incremented.
 */

type SubjectType = CreateEvidenceInput['subjectType'];

/* -------------------------------------------------------------------------- */
/* Subject resolution + ownership                                              */
/* -------------------------------------------------------------------------- */

/**
 * Resolve the owner of a claim, or `null` when the claim does not exist.
 *
 * Written out per subject type rather than generated from a table map because the
 * ownership paths genuinely differ: a project's evidence may come from a
 * contributor, while a milestone's owner is its project's owner.
 */
export async function resolveSubjectOwner(
  db: Db,
  subjectType: SubjectType,
  subjectId: string,
): Promise<{ ownerId: string; label: string } | null> {
  switch (subjectType) {
    case 'USER_SKILL': {
      const rows = await db
        .select({ userId: userSkills.userId })
        .from(userSkills)
        .where(eq(userSkills.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].userId, label: 'skill claim' } : null;
    }
    case 'PROJECT': {
      const rows = await db
        .select({ ownerId: projects.ownerId })
        .from(projects)
        .where(eq(projects.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].ownerId, label: 'project' } : null;
    }
    case 'MILESTONE': {
      const rows = await db
        .select({ ownerId: projects.ownerId, title: projectMilestones.title })
        .from(projectMilestones)
        .innerJoin(projects, eq(projectMilestones.projectId, projects.id))
        .where(eq(projectMilestones.id, subjectId))
        .limit(1);
      const row = rows[0];
      return row ? { ownerId: row.ownerId, label: `milestone "${row.title}"` } : null;
    }
    case 'EDUCATION': {
      const rows = await db
        .select({ userId: education.userId })
        .from(education)
        .where(eq(education.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].userId, label: 'education record' } : null;
    }
    case 'EXPERIENCE': {
      const rows = await db
        .select({ userId: experiences.userId })
        .from(experiences)
        .where(eq(experiences.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].userId, label: 'experience' } : null;
    }
    case 'CERTIFICATION': {
      const rows = await db
        .select({ userId: certifications.userId })
        .from(certifications)
        .where(eq(certifications.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].userId, label: 'certification' } : null;
    }
    case 'ACHIEVEMENT': {
      const rows = await db
        .select({ userId: achievements.userId })
        .from(achievements)
        .where(eq(achievements.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].userId, label: 'achievement' } : null;
    }
    case 'ASSESSMENT': {
      const rows = await db
        .select({ userId: assessments.userId })
        .from(assessments)
        .where(eq(assessments.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].userId, label: 'assessment' } : null;
    }
    case 'LEARNING_ACTIVITY': {
      const rows = await db
        .select({ userId: learningActivities.userId })
        .from(learningActivities)
        .where(eq(learningActivities.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].userId, label: 'learning activity' } : null;
    }
    case 'GOAL': {
      const rows = await db
        .select({ userId: goals.userId })
        .from(goals)
        .where(eq(goals.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].userId, label: 'goal' } : null;
    }
    case 'DOCUMENT': {
      const rows = await db
        .select({ userId: documents.userId })
        .from(documents)
        .where(eq(documents.id, subjectId))
        .limit(1);
      return rows[0] ? { ownerId: rows[0].userId, label: 'document' } : null;
    }
  }
}

/** True when the actor may attach evidence to this claim. */
export async function canWriteEvidenceFor(
  db: Db,
  subjectType: SubjectType,
  subjectId: string,
  actor: VerificationActor,
): Promise<boolean> {
  const owner = await resolveSubjectOwner(db, subjectType, subjectId);
  if (!owner) return false;
  if (actor.isAdmin) return true;
  if (owner.ownerId === actor.userId) return true;

  // A project contributor has firsthand knowledge of the work, so they may
  // corroborate it. Ownership of the claim stays with the project owner.
  if (subjectType === 'PROJECT' || subjectType === 'MILESTONE') {
    const projectId =
      subjectType === 'PROJECT'
        ? subjectId
        : (
            await db
              .select({ projectId: projectMilestones.projectId })
              .from(projectMilestones)
              .where(eq(projectMilestones.id, subjectId))
              .limit(1)
          )[0]?.projectId;

    if (!projectId) return false;
    const membership = await db
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, actor.userId)))
      .limit(1);
    return membership.length > 0;
  }

  // An accepted mentorship is standing to observe someone's work, so a mentor may attach
  // an observation to that mentee's own claims. This is deliberately narrow: it requires an
  // ACCEPTED request between these two specific people, and it grants *attachment* only.
  // It confers no trust level whatsoever — the rows land `SELF_REPORTED`, and only the
  // mentee can submit them for verification. A mentor must never be able to raise
  // somebody's trust level without their consent.
  return actorHasActiveMentorshipWith(db, actor.userId, owner.ownerId, subjectType);
}

/**
 * True when `actor` is currently mentoring `owner`.
 *
 * Kept in this module because ownership is decided here, and a second implementation of
 * "may this person speak for that claim" elsewhere would eventually disagree with this one.
 */
async function actorHasActiveMentorshipWith(
  db: Db,
  actorUserId: string,
  ownerUserId: string,
  subjectType: SubjectType,
): Promise<boolean> {
  // Only claims a mentor would plausibly have observed. A mentor cannot attach an
  // assessment to somebody's CV or their goals.
  if (subjectType !== 'USER_SKILL' && subjectType !== 'PROJECT') return false;

  const { mentorProfiles, mentorRequests } = await import('../../db/schema/mentorship');

  const [profile] = await db
    .select({ id: mentorProfiles.id })
    .from(mentorProfiles)
    .where(eq(mentorProfiles.userId, actorUserId))
    .limit(1);
  if (!profile) return false;

  const [active] = await db
    .select({ id: mentorRequests.id })
    .from(mentorRequests)
    .where(
      and(
        eq(mentorRequests.mentorProfileId, profile.id),
        eq(mentorRequests.menteeId, ownerUserId),
        eq(mentorRequests.status, 'ACCEPTED'),
      ),
    )
    .limit(1);

  return active !== undefined;
}

/* -------------------------------------------------------------------------- */
/* Evidence                                                                    */
/* -------------------------------------------------------------------------- */

export async function createEvidence(
  db: Db,
  actor: VerificationActor,
  input: CreateEvidenceInput,
  meta: { requestId?: string | undefined } = {},
) {
  const allowed = await canWriteEvidenceFor(db, input.subjectType, input.subjectId, actor);
  if (!allowed) {
    // Not found rather than forbidden: a claim the actor cannot see should not be
    // confirmed to exist.
    throw AppError.notFound('Claim');
  }

  const capturedAt = input.capturedAt ? new Date(input.capturedAt) : new Date();

  const [row] = await db
    .insert(evidence)
    .values({
      userId: actor.userId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      sourceType: input.sourceType,
      sourceRef: input.sourceRef ?? null,
      artifactUrl: input.artifactUrl ?? null,
      documentId: input.documentId ?? null,
      title: input.title,
      detail: input.detail ?? null,
      excerpt: input.excerpt ?? null,
      metricKey: input.metricKey ?? null,
      metricValue: input.metricValue ?? null,
      capturedAt,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      // Newly attached evidence is a claim about itself until someone checks it.
      verificationStatus: 'SELF_REPORTED',
    })
    .returning();

  if (!row) throw AppError.internal('Failed to attach evidence');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.EVIDENCE_CREATED,
    actorId: actor.userId,
    requestId: meta.requestId,
    targetType: input.subjectType,
    targetId: input.subjectId,
    metadata: { evidenceId: row.id, sourceType: input.sourceType },
  });

  return row;
}

export async function listEvidence(db: Db, userId: string, query: ListEvidenceQuery) {
  const filters = [eq(evidence.userId, userId), isNull(evidence.revokedAt)];
  if (query.subjectType) filters.push(eq(evidence.subjectType, query.subjectType));
  if (query.subjectId) filters.push(eq(evidence.subjectId, query.subjectId));
  if (query.verifiedOnly === 'true') {
    filters.push(sql`${evidence.verificationStatus} in ('DOCUMENT_VERIFIED','SOURCE_VERIFIED','MENTOR_VERIFIED','ORGANIZATION_VERIFIED')`);
  }

  const where = and(...filters);
  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(evidence)
      .where(where)
      .orderBy(desc(evidence.capturedAt))
      .limit(query.pageSize)
      .offset(offsetOf(query.page, query.pageSize)),
    db.select({ count: count() }).from(evidence).where(where),
  ]);

  return { rows, total: Number(totals[0]?.count ?? 0) };
}

/** Soft-revoke evidence. Retained for audit; excluded from every derived count. */
export async function revokeEvidence(
  db: Db,
  actor: VerificationActor,
  evidenceId: string,
  reason: string,
  meta: { requestId?: string | undefined } = {},
): Promise<void> {
  const [row] = await db.select().from(evidence).where(eq(evidence.id, evidenceId)).limit(1);
  if (!row) throw AppError.notFound('Evidence');

  if (!actor.isAdmin && row.userId !== actor.userId) {
    throw AppError.forbidden('You cannot revoke this evidence');
  }

  await db
    .update(evidence)
    .set({ revokedAt: new Date(), revokedReason: reason, isCurrent: false, updatedAt: new Date() })
    .where(eq(evidence.id, evidenceId));

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.EVIDENCE_REVOKED,
    actorId: actor.userId,
    requestId: meta.requestId,
    targetType: row.subjectType,
    targetId: row.subjectId,
    metadata: { evidenceId, reason },
  });

  // Revoked evidence drops out of every derived count, and the claim's level must
  // not keep resting on a decision whose artefact no longer exists.
  await refreshClaimTrust(db, row.subjectType, row.subjectId);
}

/* -------------------------------------------------------------------------- */
/* Submissions                                                                 */
/* -------------------------------------------------------------------------- */

export async function submitVerification(
  db: Db,
  userId: string,
  input: SubmitVerificationInput,
  meta: { requestId?: string | undefined } = {},
) {
  const allowed = await canWriteEvidenceFor(db, input.subjectType, input.subjectId, {
    userId,
    isAdmin: false,
  });
  if (!allowed) throw AppError.notFound('Claim');

  if (input.evidenceId) {
    const [attached] = await db
      .select({ id: evidence.id })
      .from(evidence)
      .where(
        and(
          eq(evidence.id, input.evidenceId),
          eq(evidence.subjectType, input.subjectType),
          eq(evidence.subjectId, input.subjectId),
          isNull(evidence.revokedAt),
        ),
      )
      .limit(1);
    if (!attached) throw AppError.validation('The evidence does not belong to this claim');
  }

  // An open submission for the same claim would leave two reviewers racing.
  const [open] = await db
    .select({ id: verificationSubmissions.id })
    .from(verificationSubmissions)
    .where(
      and(
        eq(verificationSubmissions.subjectType, input.subjectType),
        eq(verificationSubmissions.subjectId, input.subjectId),
        inArray(verificationSubmissions.status, ['PENDING', 'IN_REVIEW']),
      ),
    )
    .limit(1);
  if (open) throw AppError.conflict('This claim already has an open verification request');

  const [row] = await db
    .insert(verificationSubmissions)
    .values({
      userId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      evidenceId: input.evidenceId ?? null,
      documentId: input.documentId ?? null,
      requestedMethod: input.requestedMethod,
      status: 'PENDING',
      note: input.note ?? null,
    })
    .returning();

  if (!row) throw AppError.internal('Failed to submit verification request');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.VERIFICATION_SUBMITTED,
    actorId: userId,
    requestId: meta.requestId,
    targetType: input.subjectType,
    targetId: input.subjectId,
    metadata: { submissionId: row.id, requestedMethod: input.requestedMethod },
  });

  return row;
}

export async function listSubmissions(
  db: Db,
  actor: VerificationActor,
  query: ListSubmissionsQuery,
) {
  const filters = [];
  if (query.scope === 'queue') {
    // The queue is only meaningful to a reviewer. The route also checks the
    // capability, but defence in depth means a future caller cannot bypass it.
    if (!canReviewClaims(actor)) {
      throw AppError.forbidden('Queue access requires verification:review');
    }
    // A reviewer never sees their own claims in the queue — they cannot review
    // themselves, and hiding them avoids the temptation to try.
    filters.push(inArray(verificationSubmissions.status, ['PENDING', 'IN_REVIEW']));
    filters.push(sql`${verificationSubmissions.userId} <> ${actor.userId}`);
  } else {
    filters.push(eq(verificationSubmissions.userId, actor.userId));
  }
  if (query.status) filters.push(eq(verificationSubmissions.status, query.status));

  const where = and(...filters);
  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(verificationSubmissions)
      .where(where)
      .orderBy(asc(verificationSubmissions.requestedAt))
      .limit(query.pageSize)
      .offset(offsetOf(query.page, query.pageSize)),
    db.select({ count: count() }).from(verificationSubmissions).where(where),
  ]);

  return { rows, total: Number(totals[0]?.count ?? 0) };
}

/**
 * Who is acting.
 *
 * `canReview` is separate from `isAdmin` on purpose: most reviewers in this system
 * are ordinary mentors or organization members with `verification:review`, not
 * administrators. Collapsing the two would make the review queue admin-only, which
 * would defeat the mentor-verification model entirely.
 */
/**
 * Who is acting.
 *
 * `canReview` is separate from `isAdmin` on purpose: most reviewers in this system
 * are ordinary mentors or organization members with `verification:review`, not
 * administrators. Collapsing the two would make the review queue admin-only, which
 * would defeat the mentor-verification model entirely.
 *
 * `roles` is separate again: holding the review capability says you may review,
 * and your roles say what you are entitled to *attest as*.
 */
export interface VerificationActor {
  userId: string;
  isAdmin: boolean;
  canReview?: boolean;
  /**
   * `verification:review:own-org` — the narrower organization capability.
   *
   * Kept distinct from `canReview` because the two imply different scopes, and
   * collapsing them would let an organization decide for people it has no standing
   * with. What each is *allowed to decide* is resolved from `roles`, not from here.
   */
  canReviewOwnOrg?: boolean;
  /**
   * The actor's roles.
   *
   * Present so a decision can check that the reviewer is entitled to speak for the
   * institution they are attesting with. Omitting it is treated as "an ordinary
   * reviewer" (see `allowedReviewMethods`), which is the safe default: a caller that
   * does not declare roles can still mentor-review and document-review, but can
   * never organization- or admin-review.
   */
  roles?: readonly RoleCode[];
}

/**
 * Who may review at all.
 *
 * Organizations hold the narrower `verification:review:own-org`, so both count. What
 * each may then *decide* is a separate question answered by `allowedReviewMethods`.
 */
export function canReviewClaims(actor: VerificationActor): boolean {
  return actor.isAdmin || actor.canReview === true || actor.canReviewOwnOrg === true;
}

/**
 * Which verification methods this actor may attest with.
 *
 * Declared roles are authoritative when present. When they are not — an internal
 * caller or a test that only knows the actor can review — the actor is treated as a
 * general reviewer. That default is deliberately narrow: it cannot grant
 * organization or admin standing, so forgetting to pass roles fails closed.
 */
export function allowedReviewMethods(actor: VerificationActor): readonly VerificationMethod[] {
  if (actor.isAdmin) return methodsForRoles(['ADMIN']);
  if (actor.roles && actor.roles.length > 0) return methodsForRoles(actor.roles);
  return GENERAL_REVIEWER_METHODS;
}

export async function getSubmission(db: Db, actor: VerificationActor, submissionId: string) {
  const [row] = await db
    .select()
    .from(verificationSubmissions)
    .where(eq(verificationSubmissions.id, submissionId))
    .limit(1);
  if (!row) throw AppError.notFound('Verification request');

  const mayReview = canReviewClaims(actor);
  if (!mayReview && row.userId !== actor.userId) {
    throw AppError.notFound('Verification request');
  }
  return row;
}

/** A claimant may withdraw their own request while it is still open. */
export async function withdrawSubmission(
  db: Db,
  actor: VerificationActor,
  submissionId: string,
): Promise<void> {
  const row = await getSubmission(db, actor, submissionId);

  if (!['PENDING', 'IN_REVIEW', 'NEEDS_INFO'].includes(row.status)) {
    throw AppError.conflict(`A ${row.status.toLowerCase()} request cannot be withdrawn`);
  }

  await db
    .update(verificationSubmissions)
    .set({ status: 'WITHDRAWN', updatedAt: new Date() })
    .where(eq(verificationSubmissions.id, submissionId));
}

/* -------------------------------------------------------------------------- */
/* Decisions                                                                   */
/* -------------------------------------------------------------------------- */

export async function decideVerification(
  db: Db,
  reviewer: VerificationActor,
  submissionId: string,
  input: DecideVerificationInput,
  meta: { requestId?: string | undefined } = {},
) {
  const submission = await getSubmission(db, reviewer, submissionId);

  if (!['PENDING', 'IN_REVIEW', 'NEEDS_INFO'].includes(submission.status)) {
    throw AppError.conflict(`This request has already been ${submission.status.toLowerCase()}`);
  }

  // A reviewer cannot decide their own claim, admin or not: the trust layer would be
  // circular. An administrator reviewing their own claim is exactly the case where
  // the absence of a technical obstacle makes the check most necessary.
  if (submission.userId === reviewer.userId) {
    throw AppError.forbidden('You cannot review your own verification request');
  }

  // Two independent questions: may this person use this method at all, and may this
  // method grant this level? Both must pass. Checking only the second lets a mentor
  // mint organization-grade trust by simply naming the organization method.
  const authority = checkMethodAuthority(input.method, allowedReviewMethods(reviewer));
  if (!authority.allowed) {
    throw AppError.forbidden(authority.reason ?? 'Your role cannot use that verification method');
  }

  let resultingStatus: TrustStatus;
  if (input.decision === 'APPROVED') {
    const check = checkMethodGrants(input.method, input.resultingStatus as TrustStatus);
    if (!check.allowed) {
      // Rejected rather than silently downgraded: a silent downgrade would leave the
      // reviewer believing their decision carried more weight than it does.
      throw AppError.unprocessable(check.reason ?? 'This method cannot grant that trust level');
    }
    resultingStatus = input.resultingStatus as TrustStatus;
  } else if (input.decision === 'REJECTED') {
    resultingStatus = 'REJECTED';
  } else {
    // `NEEDS_INFO` is a workflow outcome, not a verdict. It must not be recorded as a
    // rejection: a reviewer asking for a clearer document is not refusing the claim,
    // and writing REJECTED here would make `deriveTrust` report the claim as rejected.
    // The current level is recorded instead, so the ledger entry reads "unchanged".
    const current = await getClaimTrust(db, submission.subjectType, submission.subjectId);
    resultingStatus = current.level as TrustStatus;
  }

  const now = new Date();

  const decisioned = await db.transaction(async (tx: Tx) => {
    const [record] = await tx
      .insert(verificationRecords)
      .values({
        // The record identifies its claim directly; `evidenceId` is the optional
        // artefact that was checked. A decision with no uploaded artefact (an
        // organization confirming employment with a reference, say) is legitimate,
        // so the column is nullable rather than forcing a fabricated artefact.
        subjectType: submission.subjectType,
        subjectId: submission.subjectId,
        evidenceId: submission.evidenceId,
        method: input.method,
        decision: input.decision,
        resultingStatus,
        reviewerId: reviewer.userId,
        notes: input.notes ?? null,
        reference: input.reference ?? null,
        decidedAt: now,
        expiresAt: input.validUntil ? new Date(input.validUntil) : null,
      })
      .returning();

    if (!record) throw AppError.internal('Failed to record verification decision');

    await tx
      .update(verificationSubmissions)
      .set({
        status:
          input.decision === 'NEEDS_INFO'
            ? 'NEEDS_INFO'
            : input.decision === 'APPROVED'
              ? 'APPROVED'
              : 'REJECTED',
        reviewNote: input.notes ?? null,
        // NEEDS_INFO is a decided state, not a pending one, so the constraint
        // `decided_at is not null` applies to it exactly as it does to APPROVED and
        // REJECTED. The claimant can act on it immediately.
        decidedAt: now,
        decidedBy: reviewer.userId,
        assignedTo: reviewer.userId,
        updatedAt: new Date(),
      })
      .where(eq(verificationSubmissions.id, submissionId));

    return record;
  });

  // The claimant is told what happened. Keyed on the submission and decision so a
  // retried decision cannot notify them twice about the same event.
  await notifyQuietly(db, {
    userId: submission.userId,
    key:
      input.decision === 'APPROVED'
        ? NOTIFICATION_KEYS.VERIFICATION_APPROVED
        : input.decision === 'REJECTED'
          ? NOTIFICATION_KEYS.VERIFICATION_REJECTED
          : NOTIFICATION_KEYS.VERIFICATION_INFO_REQUESTED,
    title:
      input.decision === 'APPROVED'
        ? 'A claim of yours was verified'
        : input.decision === 'REJECTED'
          ? 'A claim of yours was not verified'
          : 'A reviewer asked for more information',
    body:
      input.decision === 'NEEDS_INFO'
        ? 'A reviewer needs something more before they can decide.'
        : input.decision === 'APPROVED'
          ? `Your ${input.method.toLowerCase().replace(/_/g, ' ')} verification is now recorded.`
          : 'The reviewer was unable to verify this claim.',
    dedupeKey: `verification.decided:${submissionId}:${input.decision}`,
    subjectType: submission.subjectType,
    subjectId: submission.subjectId,
    actionUrl: `/verification/submissions/${submissionId}`,
  });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.VERIFICATION_DECIDED,
    actorId: reviewer.userId,
    requestId: meta.requestId,
    targetType: submission.subjectType,
    targetId: submission.subjectId,
    outcome: input.decision === 'APPROVED' ? 'SUCCESS' : 'DENIED',
    metadata: {
      submissionId,
      decision: input.decision,
      method: input.method,
      resultingStatus,
    },
  });

  // Only the evidence that was actually examined may change status. Refreshing the
  // whole claim here would promote every unrelated self-reported link on the claim.
  if (submission.evidenceId) {
    await refreshEvidenceTrust(db, submission.evidenceId);
  }

  // The claim's cached status is recomputed from the ledger, never assigned.
  await refreshClaimTrust(db, submission.subjectType, submission.subjectId);

  return decisioned;
}

/**
 * Recompute one evidence row's status from the decisions that referenced it.
 *
 * Called per evidence row rather than per claim, because a claim's level and an
 * evidence row's level are different quantities. Promoting every evidence row on a
 * claim to the claim's level would fabricate verification for artefacts nobody
 * looked at — including rows the claimant attached after the review.
 */
export async function refreshEvidenceTrust(db: Db, evidenceId: string): Promise<TrustStatus> {
  const rows = await db
    .select({
      decision: verificationRecords.decision,
      resultingStatus: verificationRecords.resultingStatus,
      revokedAt: verificationRecords.revokedAt,
      expiresAt: verificationRecords.expiresAt,
      decidedAt: verificationRecords.decidedAt,
    })
    .from(verificationRecords)
    .where(eq(verificationRecords.evidenceId, evidenceId));

  const status = deriveEvidenceTrust(
    rows.map((row): LedgerEntry => ({
      decision: row.decision,
      resultingStatus: row.resultingStatus,
      revokedAt: row.revokedAt,
      expiresAt: row.expiresAt,
      decidedAt: row.decidedAt,
    })),
  );

  await db
    .update(evidence)
    .set({ verificationStatus: status, updatedAt: new Date() })
    .where(eq(evidence.id, evidenceId));

  return status;
}

/**
 * Revoke an approval.
 *
 * This is what makes the trust layer usable in practice: a mentor who was later
 * found to have no relevant expertise, or a document that turns out to be forged,
 * must be able to lower a claim's trust — and the derived level does the rest.
 */
export async function revokeVerificationRecord(
  db: Db,
  reviewer: VerificationActor,
  recordId: string,
  reason: string,
  meta: { requestId?: string | undefined } = {},
): Promise<void> {
  // Defence in depth: the route requires the capability, but the service must not
  // depend on its caller remembering to check. Revocation lowers somebody's trust,
  // which is exactly the action that must never be reachable by accident.
  if (!canReviewClaims(reviewer)) {
    throw AppError.forbidden('Revoking a verification requires verification:review');
  }

  const [record] = await db
    .select()
    .from(verificationRecords)
    .where(eq(verificationRecords.id, recordId))
    .limit(1);
  if (!record) throw AppError.notFound('Verification record');
  if (record.revokedAt) throw AppError.conflict('This verification has already been revoked');

  await db
    .update(verificationRecords)
    .set({ revokedAt: new Date(), revokedBy: reviewer.userId })
    .where(eq(verificationRecords.id, recordId));

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.VERIFICATION_DECIDED,
    actorId: reviewer.userId,
    requestId: meta.requestId,
    targetType: record.subjectType,
    targetId: record.subjectId,
    outcome: 'DENIED',
    metadata: { recordId, action: 'revoked', reason },
  });

  await db.insert(moderationActions).values({
    // The column is named `admin_id` because a moderation row is by definition a
    // privileged action, but the actor may be a mentor reviewer rather than an admin.
    adminId: reviewer.userId,
    targetUserId: await ownerOfClaim(db, record.subjectType, record.subjectId),
    action: 'VERIFICATION_REVOKED',
    reason,
    metadata: { recordId },
  });

  // The revoked decision must also stop counting toward the evidence row it backed,
  // or the artefact would keep displaying a trust level nobody stands behind.
  if (record.evidenceId) {
    await refreshEvidenceTrust(db, record.evidenceId);
  }

  await refreshClaimTrust(db, record.subjectType, record.subjectId);
}

/** Owner of a claim, for the moderation-action audit row. */
async function ownerOfClaim(db: Db, subjectType: SubjectType, subjectId: string): Promise<string> {
  const owner = await resolveSubjectOwner(db, subjectType, subjectId);
  if (!owner) throw AppError.notFound('Claim');
  return owner.ownerId;
}

/* -------------------------------------------------------------------------- */
/* Trust derivation                                                            */
/* -------------------------------------------------------------------------- */

/**
 * A claim's trust, derived from the ledger.
 *
 * The claim's own level and its evidence rows' levels are computed separately on
 * purpose: the claim level is the strongest active approval of the claim, while each
 * evidence row reflects only the decisions that referenced that row. Collapsing the
 * two would report "3 verified documents" when one was actually checked.
 */
export async function getClaimTrust(
  db: Db,
  subjectType: SubjectType,
  subjectId: string,
): Promise<ClaimTrustView> {
  const [recordRows, evidenceRows] = await Promise.all([
    db
      .select({
        id: verificationRecords.id,
        evidenceId: verificationRecords.evidenceId,
        decision: verificationRecords.decision,
        resultingStatus: verificationRecords.resultingStatus,
        method: verificationRecords.method,
        reviewerId: verificationRecords.reviewerId,
        notes: verificationRecords.notes,
        decidedAt: verificationRecords.decidedAt,
        expiresAt: verificationRecords.expiresAt,
        revokedAt: verificationRecords.revokedAt,
      })
      .from(verificationRecords)
      .where(
        and(
          eq(verificationRecords.subjectType, subjectType),
          eq(verificationRecords.subjectId, subjectId),
        ),
      )
      .orderBy(desc(verificationRecords.decidedAt)),
    db
      .select({
        id: evidence.id,
        verificationStatus: evidence.verificationStatus,
        revokedAt: evidence.revokedAt,
      })
      .from(evidence)
      .where(
        and(
          eq(evidence.subjectType, subjectType),
          eq(evidence.subjectId, subjectId),
          isNull(evidence.revokedAt),
        ),
      ),
  ]);

  // Each evidence row derives from only the decisions that named it.
  const recordsByEvidence = new Map<string, LedgerEntry[]>();
  for (const row of recordRows) {
    if (!row.evidenceId) continue;
    const list = recordsByEvidence.get(row.evidenceId) ?? [];
    list.push({
      decision: row.decision,
      resultingStatus: row.resultingStatus,
      revokedAt: row.revokedAt,
      expiresAt: row.expiresAt,
      decidedAt: row.decidedAt,
    });
    recordsByEvidence.set(row.evidenceId, list);
  }

  // Empty history yields SELF_REPORTED, which is also the stored default, so a row
  // nobody has examined is never mistaken for verified.
  const evidenceStatusById = new Map<string, TrustStatus>(
    evidenceRows.map((row) => [row.id, deriveEvidenceTrust(recordsByEvidence.get(row.id) ?? [])]),
  );

  const ledger: LedgerEntry[] = recordRows.map((row) => ({
    decision: row.decision,
    resultingStatus: row.resultingStatus,
    revokedAt: row.revokedAt,
    expiresAt: row.expiresAt,
    decidedAt: row.decidedAt,
  }));

  const derived = deriveTrust(ledger);

  return {
    subjectType,
    subjectId,
    status: derived.status,
    level: derived.level,
    rationale: derived.rationale,
    lastApprovedAt: derived.lastApprovedAt?.toISOString() ?? null,
    lastRejectedAt: derived.lastRejectedAt?.toISOString() ?? null,
    evidenceCount: evidenceRows.length,
    verifiedEvidenceCount: evidenceRows.filter((row) =>
      isThirdPartyVerified(evidenceStatusById.get(row.id) ?? 'UNVERIFIED'),
    ).length,
    records: recordRows.map((row) => ({
      id: row.id,
      method: row.method,
      decision: row.decision,
      resultingStatus: row.resultingStatus,
      reviewerId: row.reviewerId,
      notes: row.notes,
      decidedAt: row.decidedAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
    })),
  };
}

/**
 * Recompute and persist a claim's cached trust status.
 *
 * The claim columns (`user_skills.verification_status`, `projects.verification_status`, …)
 * are denormalised for read performance. This function is the only writer, and it
 * always derives from the ledger — so the cache cannot be edited into a lie.
 */
export async function refreshClaimTrust(
  db: Db,
  subjectType: SubjectType,
  subjectId: string,
): Promise<TrustStatus> {
  const trust = await getClaimTrust(db, subjectType, subjectId);

  const setClause = {
    verificationStatus: trust.status as VerificationStatus,
    updatedAt: new Date(),
  };

  switch (subjectType) {
    case 'USER_SKILL':
      await db.update(userSkills).set(setClause).where(eq(userSkills.id, subjectId));
      await recomputeUserSkillEvidence(
        db,
        (
          await db.select({ userId: userSkills.userId }).from(userSkills).where(eq(userSkills.id, subjectId)).limit(1)
        )[0]?.userId ?? '',
      );
      break;
    case 'PROJECT':
      await db.update(projects).set(setClause).where(eq(projects.id, subjectId));
      break;
    case 'MILESTONE':
      // Milestones carry no status column; their trust is read from evidence.
      break;
    case 'EDUCATION':
      await db.update(education).set(setClause).where(eq(education.id, subjectId));
      break;
    case 'EXPERIENCE':
      await db.update(experiences).set(setClause).where(eq(experiences.id, subjectId));
      break;
    case 'CERTIFICATION':
      await db.update(certifications).set(setClause).where(eq(certifications.id, subjectId));
      break;
    case 'ACHIEVEMENT':
      await db.update(achievements).set(setClause).where(eq(achievements.id, subjectId));
      break;
    case 'ASSESSMENT':
    case 'LEARNING_ACTIVITY':
    case 'GOAL':
    case 'DOCUMENT':
      // These tables carry no verification status column; their trust lives on the
      // evidence rows, which `getClaimTrust` already reports.
      break;
  }

  // Evidence rows are deliberately NOT touched here. A claim's level and an evidence
  // row's level are different quantities, and pushing the claim's level onto every
  // row would mark unchecked artefacts as verified. Each row is refreshed by
  // `refreshEvidenceTrust` at the moment a decision that named it is written or
  // revoked — the only moments at which its status can legitimately change.

  return trust.status as TrustStatus;
}

/** Verification levels present on a user's public claims, for the talent index. */
export async function summarizeUserTrust(db: Db, userId: string) {
  const rows = await db
    .select({
      status: userSkills.verificationStatus,
      total: count(),
    })
    .from(userSkills)
    .where(eq(userSkills.userId, userId))
    .groupBy(userSkills.verificationStatus);

  return rows.map((row) => ({ status: row.status, count: Number(row.total) }));
}
