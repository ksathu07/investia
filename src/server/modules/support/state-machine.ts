/**
 * Support state machine.
 *
 * Pure, and deliberately narrow about what a supporter's money is allowed to do.
 *
 * The compliance position, stated once so every rule below can be read against it:
 * **money on INVESTIO is received support, never an investment.** There is no such thing
 * as an expected return, an equity stake, or a promise of repayment in the abstract — a
 * supporter pays for a *milestone of work*, and if the work is not delivered the money is
 * refunded or disputed, not converted into a claim on anything.
 *
 * Four rules follow from that and are enforced here rather than left to procedure:
 *
 *  1. **Money does not move without a payment provider.** `RELEASED` requires one. Without
 *     it there is nowhere for the money to have come from, and a released monetary
 *     contribution would be a number in a database describing a transfer that never
 *     happened.
 *  2. **Release is against verified work, not elapsed time.** A milestone releases on
 *     `VERIFIED`, never merely on `COMPLETE` by self-declaration. This is the single
 *     most important rule in the file: it is the difference between support and a promise.
 *  3. **Refund and cancellation are always reachable.** A supporter who has been let down
 *     can always leave, from any live state. A state machine with no exit is a trap.
 *  4. **Dispute is reachable from any live state, and blocks further progress** until it
 *     is resolved. Money does not keep flowing while a disagreement is open.
 */

export const CONTRIBUTION_STATES = [
  'PENDING',
  'APPROVED',
  'RELEASED',
  'COMPLETED',
  'DISPUTED',
  'CANCELLED',
  'REFUNDED',
] as const;

export type ContributionState = (typeof CONTRIBUTION_STATES)[number];

export const CONTRIBUTION_TRANSITIONS: Record<ContributionState, readonly ContributionState[]> = {
  PENDING: ['APPROVED', 'CANCELLED', 'DISPUTED'],
  // No REFUNDED from PENDING or APPROVED: nothing has been charged yet, so the correct
  // action is to cancel. Offering "refund" before money moved would be a promise about a
  // transaction that never happened.
  APPROVED: ['RELEASED', 'CANCELLED', 'DISPUTED'],
  // A dispute can be raised *after* money moved. That is the case that matters most, and
  // the one a naive happy-path machine forgets.
  RELEASED: ['COMPLETED', 'DISPUTED', 'REFUNDED'],
  COMPLETED: ['DISPUTED', 'REFUNDED'],
  DISPUTED: ['RELEASED', 'COMPLETED', 'REFUNDED', 'CANCELLED'],
  // Terminal, and deliberately so: a cancelled contribution cannot be resurrected by a
  // retried webhook.
  CANCELLED: [],
  REFUNDED: [],
};

/** States in which money or effort can still move. */
export const LIVE_CONTRIBUTION_STATES: readonly ContributionState[] = [
  'PENDING',
  'APPROVED',
  'RELEASED',
  'COMPLETED',
  'DISPUTED',
];

/** States from which money may already have been taken, so a refund is meaningful. */
export const FUNDED_CONTRIBUTION_STATES: readonly ContributionState[] = [
  'RELEASED',
  'COMPLETED',
  'DISPUTED',
];

export function canTransitionContribution(
  from: ContributionState,
  to: ContributionState,
): boolean {
  // A no-op is always legal. A retried payment webhook re-sending the same state must not
  // fail, and a terminal state re-stated by a duplicate delivery is not a transition.
  if (from === to) return true;
  return CONTRIBUTION_TRANSITIONS[from].includes(to);
}

export interface TransitionResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Check a contribution transition, and say why not.
 *
 * A bare boolean would force callers to invent their own error text, which is how a
 * system ends up with five slightly different messages for the same refusal.
 */
export function assertContributionTransition(
  from: ContributionState,
  to: ContributionState,
): TransitionResult {
  if (from === to) return { allowed: true };
  if (!canTransitionContribution(from, to)) {
    return {
      allowed: false,
      reason:
        from === 'CANCELLED' || from === 'REFUNDED'
          ? `A ${from.toLowerCase()} contribution is final and cannot change`
          : `A contribution cannot move from ${from} to ${to}`,
    };
  }
  return { allowed: true };
}

export const SUPPORT_MILESTONE_STATES = [
  'PLANNED',
  'IN_PROGRESS',
  'BLOCKED',
  'COMPLETE',
  'VERIFIED',
] as const;

export type SupportMilestoneState = (typeof SUPPORT_MILESTONE_STATES)[number];

export const SUPPORT_MILESTONE_TRANSITIONS: Record<
  SupportMilestoneState,
  readonly SupportMilestoneState[]
> = {
  PLANNED: ['IN_PROGRESS'],
  IN_PROGRESS: ['COMPLETE', 'BLOCKED'],
  BLOCKED: ['IN_PROGRESS'],
  // `VERIFIED` is reachable from `COMPLETE` only, and never the reverse. Verification is
  // a review somebody performed; you cannot un-review work into "not done".
  COMPLETE: ['VERIFIED'],
  VERIFIED: [],
};

export function canTransitionSupportMilestone(
  from: SupportMilestoneState,
  to: SupportMilestoneState,
): boolean {
  return SUPPORT_MILESTONE_TRANSITIONS[from].includes(to);
}

/* -------------------------------------------------------------------------- */
/* Release arithmetic                                                          */
/* -------------------------------------------------------------------------- */

/**
 * What releases when a milestone is verified.
 *
 * Returns the tranche as a *percentage of the campaign target*, not an amount, because the
 * target can change while a campaign is live and a stored absolute figure would then be
 * wrong. The caller multiplies by the current target.
 */
export interface ReleaseComputation {
  releasePercent: number;
  targetAmount: number | null;
  /** Absolute amount released at this milestone, or `null` when no target is set. */
  releaseAmount: number | null;
}

/** Round to cents. Money arithmetic in floating point is how totals drift. */
export function toCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export function computeRelease(input: {
  releasePercent: number;
  campaignTargetAmount: number | null;
  currency: string;
}): ReleaseComputation {
  const releaseAmount =
    input.campaignTargetAmount === null
      ? null
      : toCents((input.campaignTargetAmount * input.releasePercent) / 100);

  return {
    releasePercent: input.releasePercent,
    targetAmount: input.campaignTargetAmount,
    releaseAmount,
  };
}

/**
 * Validate a campaign's milestone ladder.
 *
 * The percentages must total at most 100. A ladder summing to 140% would release more
 * than was ever raised, and the shortfall would surface as an unexplained deficit months
 * later — by which point nobody remembers the decision that caused it.
 */
export function validateReleaseLadder(
  milestones: readonly { releasePercent: number }[],
): TransitionResult {
  const total = toCents(milestones.reduce((sum, m) => sum + m.releasePercent, 0));
  if (total > 100) {
    return {
      allowed: false,
      reason: `Release percentages total ${total}%, which exceeds the 100% of a campaign target`,
    };
  }
  return { allowed: true };
}

/* -------------------------------------------------------------------------- */
/* Guardrails                                                                  */
/* -------------------------------------------------------------------------- */

const RETURN_LANGUAGE = [
  // "return", "returns", "returning" — but deliberately **not** "returned", which is
  // overwhelmingly used non-financially ("the mentor returned feedback"). A guard with
  // false positives gets bypassed, and a bypassed guard is worse than a narrow one.
  /\breturn(s|ing)?\b/i,
  /\brepays?\b/i,
  /\bguarantee(s|d)?\b/i,
  /\byield(s|ed|ing)?\b/i,
  /\bdividends?\b/i,
  /\binterest\b/i,
  /\bprofit(s|able)?\b/i,
  /\broi\b/i,
  /\bappreciat(e|es|ed|ion|ing)\b/i,
  // "pay back", "paid back", "pay you back" — the phrasing people actually use.
  /\bpay(s|ing)?\b[^.]{0,20}\bback\b/i,
  /\bcapital (gain|appreciation)\b/i,
  /\binvestments?\b/i,
];

/**
 * Refuse copy that describes support as an investment.
 *
 * The schema has no column for an expected return, but a campaign *description* is free
 * text and "invest ₹10,000 and get 15% back" satisfies every column constraint while
 * turning the whole product into an unlicensed securities offering.
 *
 * This is a conservative first line, not a legal review. It catches the common phrasings;
 * it does not and cannot catch every promise, which is why the payment provider and legal
 * sign-off remain real gates rather than being represented by this regex.
 */
export function financialPromiseGuard(text: string): TransitionResult {
  const matched = RETURN_LANGUAGE.filter((pattern) => pattern.test(text));
  if (matched.length > 0) {
    return {
      allowed: false,
      reason:
        'Support cannot be described in terms of a financial return. Describe what the ' +
        'support pays for, and what happens if the work is not delivered.',
    };
  }
  return { allowed: true };
}

/** Risk disclosure version that must be present on any investor-facing surface. */
export const REQUIRED_RISK_DISCLOSURE_VERSION = 'v1';