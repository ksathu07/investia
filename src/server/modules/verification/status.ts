import type { verificationDecisionEnum, verificationStatusEnum, verificationMethodEnum } from '../../db/schema/enums';

/**
 * The trust ladder.
 *
 * INVESTIO's central claim is that "this person says they can do X" and "this has
 * been checked" must never look the same. This file is the single source of truth
 * for that ordering, and it is deliberately pure and separate from persistence.
 *
 * Two rules define it:
 *
 *  1. **A claim's trust level is derived, never assigned.** It is the highest
 *     APPROVED, non-revoked, non-expired decision on record. Nobody can flip a
 *     status field to make a claim look stronger — including an admin, and including
 *     the person who owns the claim.
 *  2. **`REJECTED` is not a level on the ladder.** It is an outcome. A rejected claim
 *     has a highest level, and separately a most-recent rejection, so a claim can be
 *     both "verified last year" and "rejected for this submission" without the two
 *     states fighting over one column.
 */

export const TRUST_LADDER = [
  'UNVERIFIED',
  'SELF_REPORTED',
  'DOCUMENT_VERIFIED',
  'SOURCE_VERIFIED',
  'MENTOR_VERIFIED',
  'ORGANIZATION_VERIFIED',
] as const;

export type TrustLevel = (typeof TRUST_LADDER)[number];

const RANK: Record<TrustLevel, number> = {
  UNVERIFIED: 0,
  SELF_REPORTED: 1,
  DOCUMENT_VERIFIED: 2,
  SOURCE_VERIFIED: 3,
  MENTOR_VERIFIED: 4,
  ORGANIZATION_VERIFIED: 5,
};

/** Display labels, in ladder order. */
export const TRUST_LABELS: Record<TrustLevel, string> = {
  UNVERIFIED: 'No evidence',
  SELF_REPORTED: 'Self-reported',
  DOCUMENT_VERIFIED: 'Document verified',
  SOURCE_VERIFIED: 'Source verified',
  MENTOR_VERIFIED: 'Mentor verified',
  ORGANIZATION_VERIFIED: 'Organization verified',
};

export function isTrustLevel(value: string): value is TrustLevel {
  return (TRUST_LADDER as readonly string[]).includes(value);
}

/** A status may be any ladder level, or the non-level outcome `REJECTED`. */
export type TrustStatus = TrustLevel | 'REJECTED';

/** Rank of a status. `REJECTED` ranks as UNVERIFIED so it can never inflate a level. */
export function trustRank(status: TrustStatus): number {
  return isTrustLevel(status) ? RANK[status] : RANK.UNVERIFIED;
}

export function highestTrust(statuses: readonly TrustStatus[]): TrustLevel {
  let best: TrustLevel = 'UNVERIFIED';
  for (const status of statuses) {
    if (trustRank(status) > trustRank(best) && isTrustLevel(status)) best = status;
  }
  return best;
}

export function isAtLeast(status: TrustStatus, minimum: TrustLevel): boolean {
  return trustRank(status) >= RANK[minimum];
}

/** True when the status means "somebody other than the owner checked this". */
export function isThirdPartyVerified(status: TrustStatus): boolean {
  return trustRank(status) >= RANK.DOCUMENT_VERIFIED;
}

/* -------------------------------------------------------------------------- */
/* Derivation from the ledger                                                 */
/* -------------------------------------------------------------------------- */

export interface LedgerEntry {
  decision: VerificationDecision;
  resultingStatus: VerificationStatus;
  /** Null once revoked. */
  revokedAt: Date | null;
  expiresAt: Date | null;
  decidedAt: Date;
}

export interface DerivedTrust {
  /** Highest APPROVED level with no active approval. Defaults to `SELF_REPORTED`. */
  level: TrustLevel;
  /** Most recent rejection, if any. */
  lastRejectedAt: Date | null;
  /** Most recent APPROVED decision, if any. */
  lastApprovedAt: Date | null;
  /** Status actually displayed: a rejection supersedes, otherwise the level. */
  status: TrustStatus;
  /** Why the derived status is what it is — shown in the UI, never guessed. */
  rationale: string;
}

/**
 * Derive a claim's trust from its append-only ledger.
 *
 * Expiry matters: a verification that was valid for a certificate can stop being
 * valid, and the ladder must reflect that without anyone editing the claim.
 * Rejection supersedes for *display* purposes — showing "verified" while the most
 * recent decision was "rejected" would be actively misleading.
 */
export function deriveTrust(entries: readonly LedgerEntry[], now = new Date()): DerivedTrust {
  const live = entries.filter((entry) => entry.revokedAt === null);

  const approvals = live
    .filter(
      (entry) =>
        entry.decision === 'APPROVED' &&
        isTrustLevel(entry.resultingStatus) &&
        (entry.expiresAt === null || entry.expiresAt.getTime() > now.getTime()),
    )
    .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime());

  const rejections = live
    .filter((entry) => entry.decision === 'REJECTED')
    .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime());

  const level = highestTrust(approvals.map((entry) => entry.resultingStatus));
  const lastApprovedAt = approvals[0]?.decidedAt ?? null;
  const lastRejectedAt = rejections[0]?.decidedAt ?? null;

  // A rejection newer than the strongest approval wins for display. This is checked
  // *before* the "no approvals" case, because a claim that was checked and refused is
  // materially different from one nobody looked at — showing "unverified" would hide
  // a decision that was actually made.
  const rejectionIsLatest =
    lastRejectedAt !== null && (lastApprovedAt === null || lastRejectedAt.getTime() > lastApprovedAt.getTime());

  if (rejectionIsLatest && lastRejectedAt) {
    return {
      level,
      lastApprovedAt,
      lastRejectedAt,
      status: 'REJECTED',
      rationale:
        level === 'UNVERIFIED'
          ? `Rejected on ${lastRejectedAt.toISOString().slice(0, 10)}; no active verification on record.`
          : `Most recent decision was a rejection on ${lastRejectedAt.toISOString().slice(0, 10)}.`,
    };
  }

  if (level === 'UNVERIFIED') {
    return {
      level,
      lastApprovedAt,
      lastRejectedAt,
      status: 'UNVERIFIED',
      rationale: 'No active verification on record.',
    };
  }

  return {
    level,
    lastApprovedAt,
    lastRejectedAt,
    status: level,
    rationale: `${TRUST_LABELS[level]} on ${(lastApprovedAt as Date).toISOString().slice(0, 10)}.`,
  };
}

/* -------------------------------------------------------------------------- */
/* Method → level                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The level a verification method can grant.
 *
 * Deliberately conservative: a mentor cannot grant organization verification, and
 * nobody can grant a level above what their own method establishes. A reviewer
 * approving with a method they are not entitled to use is rejected rather than
 * silently downgraded — a silent downgrade would leave the reviewer thinking their
 * decision had more weight than it does.
 */
type VerificationMethodKey =
  | 'DOCUMENT'
  | 'EXTERNAL_SOURCE'
  | 'MENTOR'
  | 'ORGANIZATION'
  | 'ASSESSMENT'
  | 'ADMIN_REVIEW'
  | 'SELF_DECLARATION';

const LEVEL_FOR_METHOD: Record<VerificationMethodKey, TrustLevel | null> = {
  DOCUMENT: 'DOCUMENT_VERIFIED',
  EXTERNAL_SOURCE: 'SOURCE_VERIFIED',
  MENTOR: 'MENTOR_VERIFIED',
  ORGANIZATION: 'ORGANIZATION_VERIFIED',
  ASSESSMENT: 'SOURCE_VERIFIED',
  ADMIN_REVIEW: null,
  SELF_DECLARATION: 'SELF_REPORTED',
};

export interface MethodCheck {
  allowed: boolean;
  level: TrustLevel | null;
  reason?: string;
}

/**
 * Check whether a reviewer may grant `resultingStatus` using `method`.
 *
 * The rule is one-directional: a stronger *method* can grant a *lower* level
 * (an admin reviewing with DOCUMENT yields DOCUMENT_VERIFIED), but a weaker method
 * can never grant a stronger level. Without this, a mentor could accidentally
 * manufacture organization-grade trust.
 */
export function checkMethodGrants(
  method: VerificationMethodKey,
  resultingStatus: TrustStatus,
): MethodCheck {
  const grantable = LEVEL_FOR_METHOD[method];

  if (grantable === null) {
    // ADMIN_REVIEW may grant any level up to the ceiling an admin can reasonably attest to.
    const adminCeiling: TrustLevel = 'MENTOR_VERIFIED';
    if (resultingStatus === 'REJECTED') return { allowed: true, level: null };
    return isTrustLevel(resultingStatus) && trustRank(resultingStatus) <= trustRank(adminCeiling)
      ? { allowed: true, level: resultingStatus }
      : {
          allowed: false,
          level: null,
          reason: `Admin review can grant at most ${TRUST_LABELS[adminCeiling]}.`,
        };
  }

  if (resultingStatus === 'REJECTED') return { allowed: true, level: null };

  if (!isTrustLevel(resultingStatus)) {
    return { allowed: false, level: null, reason: 'Unknown verification status.' };
  }

  if (trustRank(resultingStatus) > trustRank(grantable)) {
    return {
      allowed: false,
      level: null,
      reason: `A ${method.toLowerCase().replace(/_/g, ' ')} verification can grant at most ` +
        `${TRUST_LABELS[grantable]}, not ${TRUST_LABELS[resultingStatus]}.`,
    };
  }

  return { allowed: true, level: resultingStatus };
}

/** Decision values accepted by the append-only ledger. */
export type VerificationDecision = (typeof verificationDecisionEnum.enumValues)[number];
/** Trust statuses persisted on claims and evidence. */
export type VerificationStatus = (typeof verificationStatusEnum.enumValues)[number];
/** Methods a reviewer may attest with. */
export type VerificationMethod = (typeof verificationMethodEnum.enumValues)[number];
