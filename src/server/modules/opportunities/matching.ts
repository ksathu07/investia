import { rankOfLevel } from '../verification/status';

/**
 * Opportunity matching.
 *
 * Pure, like mentor matching, and for the same reason: a recommendation that cannot be
 * explained is an oracle, and an oracle about a person's employability is precisely the
 * failure this platform is built against.
 *
 * The rules, and the reasoning behind each:
 *
 *  1. **Skill overlap is necessary but far from sufficient.** A person who has every
 *     required skill listed and nothing verified is a weaker match than one with fewer
 *     skills and real evidence behind them. Verification is weighted heavily enough to
 *     matter, but never so heavily that an unverified person is told they cannot apply.
 *  2. **Missing skills are reported, never hidden.** A match score of 80 with two missing
 *     requirements is a different thing from a match score of 80 with none, and the user
 *     has to be able to tell the difference.
 *  3. **`minVerificationLevel` is a stated requirement, not a ranking input.** It is
 *     reported as met or unmet; it never inflates a score, because a job that happens to
 *     want verified evidence should not make an unverified candidate look better at
 *     everything else.
 *  4. **The score is never a probability.** No output of this function may be read as a
 *     likelihood of getting the job, and the limitations list says so.
 */

export type VerificationLevel =
  | 'UNVERIFIED'
  | 'SELF_REPORTED'
  | 'DOCUMENT_VERIFIED'
  | 'SOURCE_VERIFIED'
  | 'MENTOR_VERIFIED'
  | 'ORGANIZATION_VERIFIED'
  | 'REJECTED';

export interface OpportunityRequirement {
  id: string;
  title: string;
  requiredSkillSlugs: readonly string[];
  preferredSkillSlugs: readonly string[];
  minVerificationLevel: VerificationLevel;
  isRemote: boolean;
  locations: readonly string[];
  /** Closed applications cannot be matched at all. */
  deadline: Date | null;
  openingsCount: number;
  organizationId: string | null;
  /** ORGANIZATION_VERIFIED postings outrank self-reported ones. */
  verificationStatus: VerificationLevel;
}

export interface CandidateProfile {
  userId: string;
  /** Every skill the person claims, whether or not it has evidence. */
  skillSlugs: readonly string[];
  /** The subset that some third party has checked. */
  verifiedSkillSlugs: readonly string[];
  /** The strongest verification level across the person's claims. */
  strongestVerification: VerificationLevel;
  locationRegion: string | null;
  isRemoteCapable: boolean;
  /** Evidence rows backing the matched skills, for the "why" in the UI. */
  evidenceRefsBySkill: Readonly<Record<string, readonly string[]>>;
}

export interface MatchReason {
  kind: 'REQUIRED_SKILL' | 'PREFERRED_SKILL' | 'VERIFIED_SKILL' | 'LOCATION';
  detail: string;
  weight: number;
}

export interface OpportunityMatch {
  opportunityId: string;
  score: number;
  /** Not a probability of success — explicitly. */
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  reasons: MatchReason[];
  matchedSkillSlugs: string[];
  missingSkillSlugs: string[];
  /** Stated requirements not met, named. */
  unmetRequirements: string[];
  evidenceRefs: string[];
  limitations: string[];
  eligible: boolean;
}

/** The gap between adjacent levels is one rank; `REJECTED` never counts as standing. */
function levelRank(level: VerificationLevel): number {
  return level === 'REJECTED' ? 0 : rankOfLevel(level);
}

export function rankOpportunities(
  profile: CandidateProfile,
  opportunities: readonly OpportunityRequirement[],
  now = new Date(),
): OpportunityMatch[] {
  const matches = opportunities.map((opportunity) => scoreOpportunity(profile, opportunity, now));

  // Eligible first: a closed or unmet-mandatory opportunity should not outrank an open one
  // merely on score.
  return matches
    .filter((match) => match.eligible)
    .sort((a, b) => b.score - a.score || a.opportunityId.localeCompare(b.opportunityId));
}

/** Every opportunity scored, including ineligible ones, for explaining a short list. */
export function explainAllOpportunities(
  profile: CandidateProfile,
  opportunities: readonly OpportunityRequirement[],
  now = new Date(),
): OpportunityMatch[] {
  return opportunities
    .map((opportunity) => scoreOpportunity(profile, opportunity, now))
    .sort((a, b) => b.score - a.score || a.opportunityId.localeCompare(b.opportunityId));
}

function scoreOpportunity(
  profile: CandidateProfile,
  opportunity: OpportunityRequirement,
  now: Date,
): OpportunityMatch {
  const reasons: MatchReason[] = [];
  const limitations: string[] = [];
  const unmetRequirements: string[] = [];

  const has = new Set(profile.skillSlugs);
  const verified = new Set(profile.verifiedSkillSlugs);

  const matchedRequired = opportunity.requiredSkillSlugs.filter((slug) => has.has(slug));
  const missingRequired = opportunity.requiredSkillSlugs.filter((slug) => !has.has(slug));
  const matchedPreferred = opportunity.preferredSkillSlugs.filter((slug) => has.has(slug));

  if (matchedRequired.length > 0) {
    reasons.push({
      kind: 'REQUIRED_SKILL',
      detail: `Claims ${matchedRequired.length} of ${opportunity.requiredSkillSlugs.length} required skill(s): ${matchedRequired.join(', ')}.`,
      // Up to 40. Capped because having every listed skill is not the same as being able
      // to do the job, and a 100 from skill listing alone would be dishonest.
      weight: Math.min(40, matchedRequired.length * 14),
    });
  }

  // Verification is weighted inside the skill score rather than as a separate bonus, so
  // it can only ever refine what the skills already say.
  const verifiedMatched = matchedRequired.filter((slug) => verified.has(slug));
  if (verifiedMatched.length > 0) {
    reasons.push({
      kind: 'VERIFIED_SKILL',
      detail: `${verifiedMatched.length} of the matched skill(s) have been checked by somebody else: ${verifiedMatched.join(', ')}.`,
      weight: Math.min(35, verifiedMatched.length * 18),
    });
  }

  if (matchedPreferred.length > 0) {
    reasons.push({
      kind: 'PREFERRED_SKILL',
      detail: `Also claims ${matchedPreferred.length} preferred skill(s): ${matchedPreferred.join(', ')}.`,
      weight: Math.min(15, matchedPreferred.length * 7.5),
    });
  }

  if (opportunity.isRemote) {
    reasons.push({
      kind: 'LOCATION',
      detail: 'Remote, so location does not restrict this.',
      weight: 10,
    });
  } else if (profile.isRemoteCapable && profile.locationRegion === null) {
    limitations.push('This role is on-site and no location is recorded on the profile.');
  }

  // ---- stated requirements, reported rather than scored ------------------------
  if (missingRequired.length > 0) {
    unmetRequirements.push(
      `Missing required skill(s): ${missingRequired.join(', ')}.`,
    );
  }

  const levelMet = levelRank(profile.strongestVerification) >= levelRank(opportunity.minVerificationLevel);
  if (!levelMet) {
    // Reported as unmet, never as a penalty. A posting that asks for verified evidence
    // should not make an unverified candidate look worse at everything else.
    unmetRequirements.push(
      `Asks for ${opportunity.minVerificationLevel.replace(/_/g, ' ').toLowerCase()} evidence; your strongest is ${profile.strongestVerification
        .replace(/_/g, ' ')
        .toLowerCase()}.`,
    );
  }

  const closed = opportunity.deadline !== null && opportunity.deadline < now;
  if (closed) {
    unmetRequirements.push('Applications have closed.');
  }
  if (opportunity.openingsCount < 1) {
    unmetRequirements.push('There are no openings.');
  }

  // ---- confidence ------------------------------------------------------------
  const confidence = deriveConfidence({
    matchedRequired,
    verifiedMatched,
    totalRequired: opportunity.requiredSkillSlugs.length,
    evidenceRefCount: Object.values(profile.evidenceRefsBySkill).flat().length,
    limitations,
  });

  // ---- limitations, always populated ------------------------------------------
  limitations.unshift(
    'This score measures overlap with the stated requirements. It is not a prediction of success, and a high score is not a judgement of ability.',
  );
  if (verifiedMatched.length === 0 && matchedRequired.length > 0) {
    limitations.push(
      'None of the matched skills has been verified by anybody else, so this rests entirely on self-declaration.',
    );
  }
  if (opportunity.requiredSkillSlugs.length === 0) {
    limitations.push('This posting names no required skills, so the match could not be assessed.');
  }

  const evidenceRefs = [
    ...new Set(
      matchedRequired.flatMap((slug) => profile.evidenceRefsBySkill[slug] ?? []),
    ),
  ];

  return {
    opportunityId: opportunity.id,
    score: Math.round(Math.min(100, reasons.reduce((sum, reason) => sum + reason.weight, 0))),
    confidence,
    reasons,
    matchedSkillSlugs: [...matchedRequired, ...matchedPreferred].sort(),
    // Reported, never hidden: an 80 with two missing requirements is a different thing
    // from an 80 with none.
    missingSkillSlugs: missingRequired,
    unmetRequirements,
    evidenceRefs,
    limitations,
    eligible: !closed && opportunity.openingsCount >= 1,
  };
}

function deriveConfidence(input: {
  matchedRequired: readonly string[];
  verifiedMatched: readonly string[];
  totalRequired: number;
  evidenceRefCount: number;
  limitations: readonly string[];
}): 'LOW' | 'MEDIUM' | 'HIGH' {
  if (input.matchedRequired.length === 0) return 'LOW';

  // Coverage of the stated requirements, then evidence behind them.
  const coverage =
    input.totalRequired === 0 ? 0 : input.matchedRequired.length / input.totalRequired;

  if (coverage >= 0.8 && input.verifiedMatched.length >= 2 && input.evidenceRefCount >= 3) {
    return 'HIGH';
  }
  if (coverage >= 0.5 || input.verifiedMatched.length >= 1) return 'MEDIUM';
  return 'LOW';
}