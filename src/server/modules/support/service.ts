import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  supportCampaigns,
  supportContributions,
  supportDisputes,
  supportMilestones,
  supportStateHistory,
  type SupportCampaignRow,
  type SupportMilestoneRow,
} from '../../db/schema/support';
import { evidence } from '../../db/schema/trust';
import { projectMilestones } from '../../db/schema/projects';
import { AppError } from '../../lib/errors';
import { loadAuthorization } from '../../auth/policy';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import { NOTIFICATION_KEYS } from '../notifications/keys';
import { notifyQuietly } from '../notifications/service';
import {
  assertContributionTransition,
  canTransitionSupportMilestone,
  computeRelease,
  financialPromiseGuard,
  REQUIRED_RISK_DISCLOSURE_VERSION,
  toCents,
  validateReleaseLadder,
  type ContributionState,
} from './state-machine';

/**
 * The support service.
 *
 * Every rule here exists because the obvious alternative is a product that quietly becomes
 * an unlicensed investment platform. The four that shape the module:
 *
 *  1. **Money only moves against verified work.** `releaseMilestone()` requires the linked
 *     project milestone to be `COMPLETE`/`VERIFIED` *and* the linked evidence to be
 *     third-party verified. Self-declared completion releases nothing.
 *  2. **Monetary release requires a payment provider.** Without one there is nowhere for
 *     money to have come from, and a released monetary contribution would describe a
 *     transfer that never happened.
 *  3. **Idempotence by `idempotencyKey`.** A supporter pressing "contribute" twice, or a
 *     payment webhook retrying, must not produce two contributions.
 *  4. **Raised totals are recomputed, never incremented.** A counter that drifts from the
 *     rows behind it is a figure that lies to supporters about their own money.
 */

/* -------------------------------------------------------------------------- */
/* Campaigns                                                                   */
/* -------------------------------------------------------------------------- */

export interface CreateCampaignInput {
  title: string;
  description: string;
  narrative?: string | null;
  supportKind: string;
  targetAmount?: number | null;
  currency?: string;
  projectId?: string | null;
}

/**
 * Create a support campaign.
 *
 * `FINANCIAL_INVESTMENT_DISABLED` is **not** accepted here. It exists in the enum so that
 * enabling a regulated model later is an explicit, reviewed change — new value, legal
 * sign-off, provider integration — rather than something a request body could reach.
 */
export async function createCampaign(
  db: Db,
  ownerId: string,
  input: CreateCampaignInput,
  meta: { requestId?: string | undefined } = {},
): Promise<SupportCampaignRow> {
  if (input.supportKind === 'FINANCIAL_INVESTMENT_DISABLED') {
    throw AppError.forbidden(
      'Financial investment is not enabled on this platform. Support funds work; it does not ' +
        'take an equity stake or promise a return.',
    );
  }

  // The one control the schema cannot provide: every column constraint is satisfied by
  // copy that promises repayment.
  for (const text of [input.description, input.narrative ?? '', input.title]) {
    const guard = financialPromiseGuard(text);
    if (!guard.allowed) throw AppError.unprocessable(guard.reason as string);
  }

  if (input.targetAmount !== undefined && input.targetAmount !== null && input.targetAmount < 0) {
    throw AppError.validation('A target amount cannot be negative');
  }

  const [row] = await db
    .insert(supportCampaigns)
    .values({
      ownerId,
      projectId: input.projectId ?? null,
      title: input.title,
      description: input.description,
      narrative: input.narrative ?? null,
      supportKind: input.supportKind as SupportCampaignRow['supportKind'],
      targetAmount: input.targetAmount === null || input.targetAmount === undefined ? null : String(input.targetAmount),
      currency: input.currency ?? 'INR',
      // A campaign is not investor-facing until somebody with authority says so, and it
      // cannot be public without the risk disclosure attached.
      state: 'PENDING',
      isPublic: false,
      riskDisclosureVersion: null,
    })
    .returning();

  if (!row) throw AppError.internal('Failed to create support campaign');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.SUPPORT_CAMPAIGN_CREATED,
    actorId: ownerId,
    requestId: meta.requestId,
    targetType: 'SUPPORT_CAMPAIGN',
    targetId: row.id,
  });

  return row;
}

export async function getCampaign(db: Db, campaignId: string): Promise<SupportCampaignRow> {
  const [row] = await db
    .select()
    .from(supportCampaigns)
    .where(eq(supportCampaigns.id, campaignId))
    .limit(1);
  if (!row) throw AppError.notFound('Support campaign');
  return row;
}

export async function listPublicCampaigns(db: Db) {
  return db
    .select()
    .from(supportCampaigns)
    .where(
      and(
        eq(supportCampaigns.isPublic, true),
        // Campaigns share `supportStateEnum` with contributions, so "accepting support"
        // is expressed as APPROVED rather than a state of its own. Adding a campaign-only
        // enum would be cleaner and is worth doing if the two lifecycles diverge further.
        eq(supportCampaigns.state, 'APPROVED'),
        // A campaign missing its risk disclosure must not appear on any surface.
        eq(supportCampaigns.riskDisclosureVersion, REQUIRED_RISK_DISCLOSURE_VERSION),
      ),
    )
    .orderBy(desc(supportCampaigns.createdAt));
}

/* -------------------------------------------------------------------------- */
/* Review                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * A reviewer's decision on a pending campaign.
 *
 * `APPROVE` and `REJECT` are the only two. There is no "approve and publish later" — a
 * campaign is either invisible to supporters or it has cleared review.
 */
export type CampaignDecision = 'APPROVE' | 'REJECT';

export interface ReviewCampaignInput {
  decision: CampaignDecision;
  note?: string | null;
  requestId?: string | undefined;
}

/**
 * Record a reviewer's decision on a pending support campaign.
 *
 * Approving sets `riskDisclosureVersion` and `isPublic` **in the same statement**. The
 * alternative — set the flag now, disclose later — leaves a window in which a campaign
 * collects money against a disclosure that is not yet attached, and that window is the
 * whole thing the requirement exists to prevent. The schema enforces the pairing too, so
 * a future migration cannot quietly undo it.
 *
 * The re-check of `financialPromiseGuard` is deliberate. A campaign was already guarded at
 * creation, but campaigns are editable, so the text in front of a reviewer is not
 * necessarily the text that was screened. Review is the last gate before it is public, so
 * the guard runs again here rather than trusting that it ran once.
 *
 * `PENDING` is the only reviewable state. A reviewer cannot re-review an approved campaign
 * to un-approve it, because money may already have been raised against it — reversing that
 * is a refund decision, not a review decision.
 */
export async function reviewCampaign(
  db: Db,
  reviewerId: string,
  campaignId: string,
  input: ReviewCampaignInput,
): Promise<SupportCampaignRow> {
  // Checked here as well as on the route, for the same reason messaging does it in the
  // service: this function's authority is *not* derived from the campaign, so it is the one
  // place a new caller could plausibly get wrong by assuming the route already covered it.
  const { capabilities, superuser } = await loadAuthorization(db, reviewerId);
  if (!superuser && !capabilities.has('support:review')) {
    throw AppError.forbidden('Reviewing a campaign requires the support:review capability');
  }

  const campaign = await getCampaign(db, campaignId);

  if (campaign.ownerId === reviewerId) {
    // Separation of duties, and the reason this check is here rather than in the UI. A
    // reviewer who raised the campaign has nothing to review: they wrote both sides of the
    // comparison. Verification already refuses self-review for the same reason — a gate
    // somebody can pass by standing on both sides of it is not a gate.
    throw AppError.forbidden('A campaign cannot be reviewed by the person who raised it');
  }

  if (campaign.state !== 'PENDING') {
    throw AppError.conflict(
      `Only a pending campaign can be reviewed. This one is ${campaign.state}.`,
    );
  }

  if (input.decision === 'REJECT') {
    if (!input.note || input.note.trim().length === 0) {
      // A rejection the creator cannot act on is not a decision, it is a shrug.
      throw AppError.validation('A rejection needs a note the creator can act on');
    }

    const [rejected] = await db
      .update(supportCampaigns)
      .set({ state: 'CANCELLED', statusMessage: input.note.trim(), isPublic: false })
      .where(and(eq(supportCampaigns.id, campaignId), eq(supportCampaigns.state, 'PENDING')))
      .returning();

    if (!rejected) throw AppError.conflict('Campaign was already reviewed');

    await writeAuditLog(db, {
      action: AUDIT_ACTIONS.SUPPORT_CAMPAIGN_REJECTED,
      actorId: reviewerId,
      requestId: input.requestId,
      targetType: 'SUPPORT_CAMPAIGN',
      targetId: campaignId,
      metadata: { note: input.note.trim() },
    });

    return rejected;
  }

  const guard = financialPromiseGuard(
    [campaign.title, campaign.description, campaign.narrative ?? ''].join('\n'),
  );
  if (!guard.allowed) {
    throw AppError.unprocessable(
      `This copy cannot be published as support: ${guard.reason as string}`,
    );
  }

  const [approved] = await db
    .update(supportCampaigns)
    .set({
      state: 'APPROVED',
      isPublic: true,
      riskDisclosureVersion: REQUIRED_RISK_DISCLOSURE_VERSION,
      statusMessage: input.note?.trim() || null,
      reviewedBy: reviewerId,
      reviewedAt: new Date(),
    })
    .where(and(eq(supportCampaigns.id, campaignId), eq(supportCampaigns.state, 'PENDING')))
    .returning();

  if (!approved) throw AppError.conflict('Campaign was already reviewed');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.SUPPORT_CAMPAIGN_APPROVED,
    actorId: reviewerId,
    requestId: input.requestId,
    targetType: 'SUPPORT_CAMPAIGN',
    targetId: campaignId,
    diff: { state: { from: 'PENDING', to: 'APPROVED' } },
  });

  return approved;
}

/**
 * Campaigns awaiting review.
 *
 * Admin-scoped: there is deliberately no equivalent public or owner-scoped query, because
 * "which campaigns have I not been told about yet" is not a question any non-reviewer has
 * standing to ask.
 */
export async function listPendingCampaigns(db: Db, limit = 50) {
  return db
    .select()
    .from(supportCampaigns)
    .where(eq(supportCampaigns.state, 'PENDING'))
    .orderBy(asc(supportCampaigns.createdAt))
    .limit(limit);
}

export async function listCampaignMilestones(db: Db, campaignId: string) {
  return db
    .select()
    .from(supportMilestones)
    .where(eq(supportMilestones.campaignId, campaignId))
    .orderBy(asc(supportMilestones.orderIndex));
}

/* -------------------------------------------------------------------------- */
/* Milestones                                                                  */
/* -------------------------------------------------------------------------- */

export interface CreateMilestoneInput {
  title: string;
  description?: string | null;
  releasePercent: number;
  requiredProjectMilestoneId?: string | null;
  requiredEvidenceId?: string | null;
}

/**
 * Append a release milestone.
 *
 * The ladder is re-validated on every append rather than only at creation, because a
 * campaign's milestones are added over time and a ladder that summed to 120% when the
 * second was added would otherwise sit there until the third release failed.
 */
export async function addMilestone(
  db: Db,
  actorUserId: string,
  campaignId: string,
  input: CreateMilestoneInput,
): Promise<SupportMilestoneRow> {
  const campaign = await getCampaign(db, campaignId);
  assertCampaignOwner(campaign, actorUserId);

  const existing = await listCampaignMilestones(db, campaignId);
  const ladder = validateReleaseLadder([
    ...existing.map((m) => ({ releasePercent: Number(m.releasePercent) })),
    { releasePercent: input.releasePercent },
  ]);
  if (!ladder.allowed) throw AppError.unprocessable(ladder.reason as string);

  const [row] = await db
    .insert(supportMilestones)
    .values({
      campaignId,
      title: input.title,
      description: input.description ?? null,
      releasePercent: String(input.releasePercent),
      requiredProjectMilestoneId: input.requiredProjectMilestoneId ?? null,
      requiredEvidenceId: input.requiredEvidenceId ?? null,
      orderIndex: existing.length,
      status: 'PLANNED',
    })
    .returning();

  if (!row) throw AppError.internal('Failed to add support milestone');
  return row;
}

/** Move a support milestone into progress. */
export async function startMilestone(db: Db, actorUserId: string, milestoneId: string) {
  const milestone = await getMilestone(db, milestoneId);
  assertCampaignOwner(await getCampaign(db, milestone.campaignId), actorUserId);
  assertMilestoneTransition(milestone.status, 'IN_PROGRESS');
  return setMilestoneStatus(db, milestoneId, 'IN_PROGRESS', {});
}

/**
 * Mark a support milestone complete — and, separately, verify it.
 *
 * Split deliberately: `COMPLETE` is a self-declaration by whoever raised the support, and
 * releases nothing. `VERIFIED` is a review, and `releaseMilestone()` requires it. If the
 * two were one action, the person asking for money would also be the person approving
 * their own release.
 */
export async function completeMilestone(db: Db, actorUserId: string, milestoneId: string) {
  const milestone = await getMilestone(db, milestoneId);
  assertCampaignOwner(await getCampaign(db, milestone.campaignId), actorUserId);
  assertMilestoneTransition(milestone.status, 'COMPLETE');
  return setMilestoneStatus(db, milestoneId, 'COMPLETE', { completedAt: new Date() });
}

/**
 * Verify a completed milestone.
 *
 * The campaign owner is refused here rather than at the route, because this is the check
 * that matters most: a person raising support must never be the person who approves their
 * own release. Authority itself is the route's capability gate; ownership cannot be
 * expressed as a capability, so it lives here where a non-HTTP caller cannot skip it.
 */
export async function verifyMilestone(db: Db, actorUserId: string, milestoneId: string) {
  const milestone = await getMilestone(db, milestoneId);
  const campaign = await getCampaign(db, milestone.campaignId);
  assertNotCampaignOwner(campaign, actorUserId, 'verify');
  assertMilestoneTransition(milestone.status, 'VERIFIED');
  const row = await setMilestoneStatus(db, milestoneId, 'VERIFIED', {
    completedAt: milestone.completedAt ?? new Date(),
    verifiedAt: new Date(),
    verifiedBy: actorUserId,
  });

  await notifyQuietly(db, {
    userId: campaign.ownerId,
    key: NOTIFICATION_KEYS.SUPPORT_MILESTONE_VERIFIED,
    title: 'A support milestone was verified',
    // Names the milestone and not the amount. What a milestone is worth is computed at
    // release time from real rows, and a number stated here would be a figure that could
    // drift from the release.
    body: `"${milestone.title}" was verified by somebody other than you. Funds for it can now be released.`,
    actionUrl: `/support/milestones/${milestoneId}`,
    subjectType: 'SUPPORT_MILESTONE',
    subjectId: milestoneId,
    dedupeKey: `support.milestone.verified:${milestoneId}`,
  });

  return row;
}

/** The owner of the campaign a support milestone belongs to. */
export async function getMilestoneCampaignOwner(db: Db, milestoneId: string): Promise<string> {
  const milestone = await getMilestone(db, milestoneId);
  return (await getCampaign(db, milestone.campaignId)).ownerId;
}

async function setMilestoneStatus(
  db: Db,
  milestoneId: string,
  status: SupportMilestoneRow['status'],
  extra: Partial<SupportMilestoneRow>,
) {
  const [row] = await db
    .update(supportMilestones)
    .set({ status, ...extra, updatedAt: new Date() })
    .where(eq(supportMilestones.id, milestoneId))
    .returning();
  if (!row) throw AppError.internal('Failed to update support milestone');
  return row;
}

function assertMilestoneTransition(
  from: SupportMilestoneRow['status'],
  to: SupportMilestoneRow['status'],
): void {
  if (!canTransitionSupportMilestone(from, to)) {
    throw AppError.conflict(`A support milestone cannot move from ${from} to ${to}`);
  }
}

async function getMilestone(db: Db, milestoneId: string): Promise<SupportMilestoneRow> {
  const [row] = await db
    .select()
    .from(supportMilestones)
    .where(eq(supportMilestones.id, milestoneId))
    .limit(1);
  if (!row) throw AppError.notFound('Support milestone');
  return row;
}

/* -------------------------------------------------------------------------- */
/* Release                                                                     */
/* -------------------------------------------------------------------------- */

export interface ReleaseCheck {
  allowed: boolean;
  reason?: string;
}

/**
 * Whether a milestone may release funds.
 *
 * This is the single most important check in the module. Support is released against
 * *verified completion of work*, never against elapsed time and never against the
 * recipient's own word.
 */
export async function assertReleaseAllowed(
  db: Db,
  milestone: SupportMilestoneRow,
  campaign: SupportCampaignRow,
): Promise<ReleaseCheck> {
  if (milestone.status !== 'VERIFIED') {
    return {
      allowed: false,
      reason: `Release requires a VERIFIED milestone. This one is ${milestone.status}. Self-declared completion releases nothing.`,
    };
  }

  if (campaign.paymentProvider === null) {
    return {
      allowed: false,
      reason:
        'No payment provider is connected, so there is no money to release. Non-monetary ' +
        'support can still be marked released as in-kind effort.',
    };
  }

  // When a milestone is tied to real project work, that work must be verified too.
  if (milestone.requiredProjectMilestoneId) {
    const [projectMilestone] = await db
      .select({ status: projectMilestones.status })
      .from(projectMilestones)
      .where(eq(projectMilestones.id, milestone.requiredProjectMilestoneId))
      .limit(1);

    if (!projectMilestone) {
      return { allowed: false, reason: 'The linked project milestone no longer exists' };
    }
    if (projectMilestone.status !== 'COMPLETE' && projectMilestone.status !== 'VERIFIED') {
      return {
        allowed: false,
        reason: `Linked project milestone is ${projectMilestone.status}, not complete`,
      };
    }
  }

  // Likewise for the evidence the milestone rests on.
  if (milestone.requiredEvidenceId) {
    const [artefact] = await db
      .select({ verificationStatus: evidence.verificationStatus })
      .from(evidence)
      .where(eq(evidence.id, milestone.requiredEvidenceId))
      .limit(1);

    if (!artefact) {
      return { allowed: false, reason: 'The linked evidence no longer exists' };
    }
    if (!isThirdPartyVerified(artefact.verificationStatus)) {
      return {
        allowed: false,
        reason: `Linked evidence is ${artefact.verificationStatus}, so it does not yet support a release`,
      };
    }
  }

  return { allowed: true };
}

/**
 * Release the funds attached to a verified milestone.
 *
 * Contributions already approved against this milestone move to `RELEASED`, the campaign's
 * raised total is recomputed from the rows, and every transition is journalled.
 */
export async function releaseMilestone(db: Db, actorUserId: string, milestoneId: string) {
  const milestone = await getMilestone(db, milestoneId);
  const campaign = await getCampaign(db, milestone.campaignId);

  assertNotCampaignOwner(campaign, actorUserId, 'release support for');

  const check = await assertReleaseAllowed(db, milestone, campaign);
  if (!check.allowed) throw AppError.unprocessable(check.reason as string);

  const release = computeRelease({
    releasePercent: Number(milestone.releasePercent),
    campaignTargetAmount:
      campaign.targetAmount === null ? null : Number(campaign.targetAmount),
    currency: campaign.currency,
  });

  const now = new Date();
  const released = await db.transaction(async (tx) => {
    const updatedMilestone = await setMilestoneStatus(tx, milestoneId, 'VERIFIED', {
      releasedAmount: release.releaseAmount === null ? null : String(release.releaseAmount),
    } as Partial<SupportMilestoneRow>);

    const releasedContributions = await tx
      .update(supportContributions)
      .set({ state: 'RELEASED', releasedAt: now, updatedAt: now })
      .where(
        and(
          eq(supportContributions.milestoneId, milestoneId),
          eq(supportContributions.state, 'APPROVED'),
        ),
      )
      .returning();

    for (const contribution of releasedContributions) {
      await journalTransition(tx, {
        contributionId: contribution.id,
        fromState: 'APPROVED',
        toState: 'RELEASED',
        changedBy: actorUserId,
        reason: `Released on verified support milestone "${milestone.title}"`,
      });
    }

    await recomputeRaisedTotal(tx, campaign.id);

    return { updatedMilestone, releasedCount: releasedContributions.length };
  });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.SUPPORT_STATE_CHANGED,
    actorId: actorUserId,
    targetType: 'SUPPORT_MILESTONE',
    targetId: milestoneId,
    metadata: { releasedContributions: released.releasedCount },
  });

  // Supporters hear about their own money, and the owner hears about the release. The
  // supporter notification is the whole point of the product: somebody who gave money is
  // told it moved, by name, with the milestone it moved against.
  const releasedSupporters = await db
    .select({ userId: supportContributions.contributorId })
    .from(supportContributions)
    .where(
      and(
        eq(supportContributions.milestoneId, milestoneId),
        eq(supportContributions.state, 'RELEASED'),
      ),
    );

  const releasedAmount = release.releaseAmount;
  for (const supporter of releasedSupporters) {
    await notifyQuietly(db, {
      userId: supporter.userId,
      key: NOTIFICATION_KEYS.SUPPORT_MILESTONE_RELEASED,
      title: 'Support was released for a milestone',
      body: releasedAmount === null
        ? `"${milestone.title}" is verified, so the support you recorded against it is now in the released total.`
        : `${(releasedAmount / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${campaign.currency} was released against "${milestone.title}".`,
      actionUrl: `/support/campaigns/${campaign.id}`,
      subjectType: 'SUPPORT_MILESTONE',
      subjectId: milestoneId,
      dedupeKey: `support.milestone.released:${milestoneId}`,
    });
  }

  if (campaign.ownerId !== actorUserId) {
    // The same dedupe key as the supporters above, which is correct rather than sloppy:
    // dedupe is scoped per user, so if the owner also contributed to their own campaign
    // this second call collapses into the first and they are told once instead of twice.
    await notifyQuietly(db, {
      userId: campaign.ownerId,
      key: NOTIFICATION_KEYS.SUPPORT_MILESTONE_RELEASED,
      title: 'Support was released for a milestone',
      body: releasedAmount === null
        ? `"${milestone.title}" was released. ${released.releasedCount} contribution(s) moved to released.`
        : `${(releasedAmount / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${campaign.currency} was released against "${milestone.title}".`,
      actionUrl: `/support/milestones/${milestoneId}`,
      subjectType: 'SUPPORT_MILESTONE',
      subjectId: milestoneId,
      dedupeKey: `support.milestone.released:${milestoneId}`,
    });
  }

  return released;
}

/* -------------------------------------------------------------------------- */
/* Contributions                                                               */
/* -------------------------------------------------------------------------- */

export interface CreateContributionInput {
  campaignId: string;
  contributionType: 'MONETARY' | 'IN_KIND' | 'ADVISORY';
  amount?: number | null;
  milestoneId?: string | null;
  inKindDescription?: string | null;
  inKindHours?: number | null;
  message?: string | null;
  /** Supplied by the caller so a double submit is a no-op rather than a second charge. */
  idempotencyKey?: string | null;
}

/**
 * Record a supporter's commitment.
 *
 * Money is recorded as **received support**: the row says who gave what, and says nothing
 * about what they get back beyond the milestone it is earmarked for.
 *
 * The campaign owner is notified, and only the owner. Notifying every supporter of every
 * campaign on the platform would mean telling people about other people's money in a product
 * whose entire claim is that it does not do that.
 */
export async function createContribution(
  db: Db,
  contributorId: string,
  input: CreateContributionInput,
  meta: { requestId?: string | undefined } = {},
) {
  const campaign = await getCampaign(db, input.campaignId);

  if (campaign.state !== 'APPROVED') {
    throw AppError.conflict('This campaign has not been approved to accept support yet');
  }

  if (input.contributionType === 'MONETARY') {
    // Without this, a supporter could be told "contribution received" for money that no
    // payment provider ever took.
    if (campaign.paymentProvider === null) {
      throw AppError.conflict(
        'No payment provider is connected, so monetary support cannot be accepted yet. ' +
          'In-kind and advisory support can still be offered.',
      );
    }
    if (input.amount === undefined || input.amount === null || input.amount <= 0) {
      throw AppError.validation('A monetary contribution needs a positive amount');
    }
  }

  if (input.message) {
    const guard = financialPromiseGuard(input.message);
    if (!guard.allowed) throw AppError.unprocessable(guard.reason as string);
  }

  // Idempotence: the same supporter re-submitting the same key returns the original row
  // rather than creating a second contribution.
  if (input.idempotencyKey) {
    const [existing] = await db
      .select()
      .from(supportContributions)
      .where(
        and(
          eq(supportContributions.contributorId, contributorId),
          eq(supportContributions.idempotencyKey, input.idempotencyKey),
        ),
      )
      .limit(1);
    if (existing) return existing;
  }

  const [row] = await db
    .insert(supportContributions)
    .values({
      campaignId: input.campaignId,
      contributorId,
      milestoneId: input.milestoneId ?? null,
      contributionType: input.contributionType,
      amount: input.amount === undefined || input.amount === null ? null : String(toCents(input.amount)),
      currency: campaign.currency,
      inKindDescription: input.inKindDescription ?? null,
      inKindHours: input.inKindHours === null || input.inKindHours === undefined ? null : String(input.inKindHours),
      message: input.message ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      state: 'PENDING',
    })
    .returning();

  if (!row) throw AppError.internal('Failed to record contribution');

  await journalTransition(db, {
    contributionId: row.id,
    fromState: null,
    toState: 'PENDING',
    changedBy: contributorId,
    reason: 'Contribution recorded, awaiting review',
  });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.SUPPORT_CONTRIBUTION_CREATED,
    actorId: contributorId,
    requestId: meta.requestId,
    targetType: 'SUPPORT_CONTRIBUTION',
    targetId: row.id,
    metadata: { campaignId: input.campaignId, type: input.contributionType },
  });

  if (campaign.ownerId !== contributorId) {
    // Keyed on the contribution, so a retried webhook or a double submit notifies once.
    await notifyQuietly(db, {
      userId: campaign.ownerId,
      key: NOTIFICATION_KEYS.SUPPORT_CONTRIBUTION_RECEIVED,
      title: 'You received support',
      body: describeContribution(row),
      actionUrl: `/support/campaigns/${campaign.id}`,
      subjectType: 'SUPPORT_CONTRIBUTION',
      subjectId: row.id,
      dedupeKey: `support.contribution:${row.id}`,
    });
  }

  return row;
}

/**
 * A supporter-facing sentence for a contribution.
 *
 * Deliberately says *support*, never *payment* or *earned*. The amount is the supporter's
 * own figure and they have already seen it; what the owner needs is who and what kind, not
 * a number that reads like revenue.
 */
function describeContribution(row: {
  contributionType: string;
  amount: string | null;
  currency: string;
  inKindDescription: string | null;
  inKindHours: string | null;
  message: string | null;
}): string {
  if (row.contributionType === 'MONETARY' && row.amount !== null) {
    const major = Number(row.amount) / 100;
    return `Monetary support of ${major.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${row.currency} was recorded against your campaign.`;
  }
  if (row.contributionType === 'IN_KIND') {
    const hours = row.inKindHours === null ? '' : ` (${row.inKindHours} hours)`;
    return `In-kind support was recorded: ${row.inKindDescription ?? 'contribution'}${hours}.`;
  }
  return row.message ? `Advisory support was recorded: ${row.message}` : 'Advisory support was recorded.';
}

/** Move a contribution to a new state, with the transition journalled. */
export async function transitionContribution(
  db: Db,
  actorUserId: string,
  contributionId: string,
  to: ContributionState,
  reason?: string,
) {
  const [contribution] = await db
    .select()
    .from(supportContributions)
    .where(eq(supportContributions.id, contributionId))
    .limit(1);
  if (!contribution) throw AppError.notFound('Contribution');

  const from = contribution.state;
  const transition = assertContributionTransition(from, to);
  if (!transition.allowed) throw AppError.conflict(transition.reason as string);

  if (to === 'RELEASED') {
    const campaign = await getCampaign(db, contribution.campaignId);
    if (contribution.contributionType === 'MONETARY' && campaign.paymentProvider === null) {
      throw AppError.unprocessable(
        'Cannot release monetary support without a connected payment provider',
      );
    }
  }

  const now = new Date();
  const [row] = await db
    .update(supportContributions)
    .set({
      state: to,
      approvedAt: to === 'APPROVED' ? now : contribution.approvedAt,
      releasedAt: to === 'RELEASED' ? now : contribution.releasedAt,
      completedAt: to === 'COMPLETED' ? now : contribution.completedAt,
      cancelledAt: to === 'CANCELLED' ? now : contribution.cancelledAt,
      updatedAt: now,
    })
    .where(eq(supportContributions.id, contributionId))
    .returning();

  await journalTransition(db, {
    contributionId,
    fromState: from,
    toState: to,
    changedBy: actorUserId,
    reason: reason ?? null,
  });

  await recomputeRaisedTotal(db, contribution.campaignId);
  return row;
}

/**
 * Recompute a campaign's raised amount and contributor count from the rows.
 *
 * The only writer. Deriving rather than incrementing is what keeps the figure a supporter
 * is shown honest — a counter that drifts is a number that lies about somebody's money.
 */
export async function recomputeRaisedTotal(db: Db, campaignId: string): Promise<void> {
  const [totals] = await db
    .select({
      raised: sql<string>`coalesce(sum(case when ${supportContributions.state} in ('RELEASED','COMPLETED') and ${supportContributions.contributionType} = 'MONETARY' then ${supportContributions.amount} else 0 end), 0)`,
      contributors: sql<number>`count(distinct ${supportContributions.contributorId}) filter (where ${supportContributions.state} in ('RELEASED','COMPLETED'))`,
    })
    .from(supportContributions)
    .where(eq(supportContributions.campaignId, campaignId));

  await db
    .update(supportCampaigns)
    .set({
      // Only released/completed money counts as raised. A pending or approved
      // contribution is an intention, not money received.
      raisedAmount: toCents(Number(totals?.raised ?? 0)).toFixed(2),
      contributorCount: Number(totals?.contributors ?? 0),
      updatedAt: new Date(),
    })
    .where(eq(supportCampaigns.id, campaignId));
}

/* -------------------------------------------------------------------------- */
/* Disputes                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Raise a dispute.
 *
 * Open to the supporter who made the contribution and to the campaign owner. That symmetry
 * is deliberate: the person who gave the money and the person who promised the work both
 * have standing, and a dispute mechanism only one of them can reach is not a mechanism at
 * all.
 */
export async function raiseDispute(
  db: Db,
  actorUserId: string,
  contributionId: string,
  reason: string,
  description: string,
) {
  const [contribution] = await db
    .select()
    .from(supportContributions)
    .where(eq(supportContributions.id, contributionId))
    .limit(1);
  if (!contribution) throw AppError.notFound('Contribution');

  const campaign = await getCampaign(db, contribution.campaignId);
  if (contribution.contributorId !== actorUserId && campaign.ownerId !== actorUserId) {
    throw AppError.notFound('Contribution');
  }

  const [row] = await db
    .insert(supportDisputes)
    .values({
      contributionId,
      campaignId: contribution.campaignId,
      raisedBy: actorUserId,
      reason,
      description,
      status: 'OPEN',
    })
    .returning();

  if (!row) throw AppError.internal('Failed to raise dispute');

  // The contribution is marked DISPUTED so it stops counting toward the raised total while
  // the disagreement is open. Money does not keep flowing during a dispute.
  if (contribution.state !== 'DISPUTED') {
    await transitionContribution(
      db,
      actorUserId,
      contributionId,
      'DISPUTED',
      `Dispute raised: ${reason}`,
    );
  }

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.SUPPORT_DISPUTE_RAISED,
    actorId: actorUserId,
    targetType: 'SUPPORT_DISPUTE',
    targetId: row.id,
    metadata: { contributionId, reason },
  });

  // The other party, and only the other party. A dispute can be raised by the supporter or
  // by the campaign owner, and whoever did not raise it is the one who needs to know that
  // money has stopped moving.
  const counterpartId =
    actorUserId === contribution.contributorId ? campaign.ownerId : contribution.contributorId;

  if (counterpartId !== actorUserId) {
    await notifyQuietly(db, {
      userId: counterpartId,
      key: NOTIFICATION_KEYS.SUPPORT_DISPUTE_RAISED,
      title: 'A support dispute was raised',
      body: `A dispute was raised against "${campaign.title}" (${reason}). The contribution no longer counts toward the raised total while it is open.`,
      actionUrl: `/support/campaigns/${campaign.id}`,
      subjectType: 'SUPPORT_DISPUTE',
      subjectId: row.id,
      dedupeKey: `support.dispute.raised:${row.id}`,
    });
  }

  return row;
}

/** Append to the immutable transition journal. */
async function journalTransition(
  db: Db,
  input: {
    contributionId: string;
    fromState: ContributionState | null;
    toState: ContributionState;
    changedBy: string;
    reason: string | null;
  },
): Promise<void> {
  await db.insert(supportStateHistory).values({
    contributionId: input.contributionId,
    fromState: input.fromState,
    toState: input.toState,
    changedBy: input.changedBy,
    reason: input.reason,
  });
}

/* -------------------------------------------------------------------------- */
/* helpers                                                                     */
/* -------------------------------------------------------------------------- */

function assertCampaignOwner(campaign: SupportCampaignRow, actorUserId: string): void {
  if (campaign.ownerId !== actorUserId) {
    throw AppError.forbidden('You do not own this campaign');
  }
}

/** The person asking for money must not be the person who approves their own release. */
function assertNotCampaignOwner(
  campaign: SupportCampaignRow,
  actorUserId: string,
  action: string,
): void {
  if (campaign.ownerId === actorUserId) {
    throw AppError.forbidden(`You cannot ${action} your own support campaign`);
  }
}

function isThirdPartyVerified(status: string): boolean {
  return (
    status === 'DOCUMENT_VERIFIED' ||
    status === 'SOURCE_VERIFIED' ||
    status === 'MENTOR_VERIFIED' ||
    status === 'ORGANIZATION_VERIFIED'
  );
}