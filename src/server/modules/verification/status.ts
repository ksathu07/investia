import type { verificationDecisionEnum, verificationStatusEnum, verificationMethodEnum } from '../../db/schema/enums';
import type { RoleCode } from '../../auth/capabilities';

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

/**
 * Numeric rank of a ladder level.
 *
 * Exported so opportunity matching can order verification levels without restating the
 * ladder. Restating it would be the first step towards the two disagreeing, and a
 * "minimum verification level" filter that ranks differently from the badge shown
 * everywhere else would be indefensible.
 */
export function rankOfLevel(level: TrustLevel): number {
  return RANK[level];
}

function rankOf(status: TrustStatus): number {
  return isTrustLevel(status) ? RANK[status] : RANK.UNVERIFIED;
}

/** Rank of a status. `REJECTED` ranks as UNVERIFIED so it can never inflate a level. */
export function trustRank(status: TrustStatus): number {
  return rankOf(status);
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
/* Evidence-level derivation                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The trust carried by a single piece of evidence.
 *
 * This exists because a claim's level and an evidence row's level are **not** the
 * same quantity. A claim may be mentor-verified because of one checked document
 * while it also carries three unchecked self-reported links. Copying the claim's
 * level onto every one of those rows would manufacture evidence that was never
 * examined — the exact failure mode this system exists to avoid. So each evidence
 * row derives only from the decisions that referenced *that row*.
 *
 * Evidence that has never been checked is `SELF_REPORTED`, not `UNVERIFIED`: the
 * person did provide something, and the ladder should say so honestly.
 */
export function deriveEvidenceTrust(
  entries: readonly LedgerEntry[],
  now = new Date(),
): TrustStatus {
  const level = deriveTrust(entries, now).level;
  return level === 'UNVERIFIED' ? 'SELF_REPORTED' : level;
}

/* -------------------------------------------------------------------------- */
/* Method -> level                                                             */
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

/**
 * Which methods a role is entitled to *use*, independent of what level they grant.
 *
 * `checkMethodGrants` alone is not enough. It asks "is this method strong enough to
 * establish that level?", but not "is this person entitled to speak for that
 * institution?". Without this table a mentor — who holds `verification:review` —
 * could attest with method `ORGANIZATION` and mint organization-grade trust, which
 * is precisely the failure the ladder exists to prevent.
 *
 * Note the asymmetry with the ladder: `SELF_DECLARATION` is granted to nobody here.
 * A claimant already has their own word; letting a *reviewer* file a
 * self-declaration would turn "verified by nobody" into a ledger entry.
 */
const METHODS_FOR_ROLE: Record<RoleCode, readonly VerificationMethodKey[]> = {
  TALENT: [],
  INVESTOR: [],
  // A mentor has firsthand standing over their own field, and can check documents
  // and public sources on anyone's claim.
  MENTOR: ['DOCUMENT', 'EXTERNAL_SOURCE', 'MENTOR', 'ASSESSMENT'],
  // An organization speaks for employment and enrollment — but only within its own
  // scope, which the route enforces separately via `verification:review:own-org`.
  ORGANIZATION: ['DOCUMENT', 'EXTERNAL_SOURCE', 'ORGANIZATION'],
  ADMIN: ['DOCUMENT', 'EXTERNAL_SOURCE', 'MENTOR', 'ORGANIZATION', 'ASSESSMENT', 'ADMIN_REVIEW'],
};

const NO_METHODS: readonly VerificationMethodKey[] = [];

/** Every method a general (non-role-specific) reviewer may use. */
export const GENERAL_REVIEWER_METHODS: readonly VerificationMethodKey[] = [
  'DOCUMENT',
  'EXTERNAL_SOURCE',
  'MENTOR',
  'ASSESSMENT',
];

/**
 * Methods the given roles may attest with.
 *
 * Roles are unioned: a user who is both a mentor and an organization member may use
 * either institution's method, because the second role genuinely grants that standing.
 */
export function methodsForRoles(roles: readonly RoleCode[]): readonly VerificationMethodKey[] {
  if (roles.length === 0) return NO_METHODS;
  const set = new Set<VerificationMethodKey>();
  for (const role of roles) for (const method of METHODS_FOR_ROLE[role]) set.add(method);
  return [...set];
}

/**
 * Check that an actor may attest with `method` at all.
 *
 * Separate from `checkMethodGrants` on purpose: that answers "how strong is this
 * method", this answers "does this person get to use it".
 */
export function checkMethodAuthority(
  method: VerificationMethodKey,
  allowed: readonly string[],
): MethodCheck {
  if (allowed.includes(method)) return { allowed: true, level: null };
  return {
    allowed: false,
    level: null,
    reason: `Your role cannot attest with ${method.toLowerCase().replace(/_/g, ' ')}.`,
  };
}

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
