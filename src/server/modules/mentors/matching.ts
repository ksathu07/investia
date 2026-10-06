/**
 * Mentor matching.
 *
 * A pure function from a mentee's stated needs to an ordered, explained list of mentors.
 * Three properties are deliberate:
 *
 *  1. **Every suggestion explains itself.** A rank with no reason is an oracle, and an
 *     oracle about a person is the failure mode this platform is built against. Each match
 *     returns the named reasons that produced it.
 *  2. **Being a mentor is opt-in and capacity-bounded.** Someone who is `UNAVAILABLE` or
 *     already at `maxMentees` is not suggested, and the exclusion is reported rather than
 *     silently applied — a mentee told "no mentors found" learns nothing about why.
 *  3. **Verified standing outranks volume of claims.** A mentor with real verified
 *     expertise is preferred, but a capable mentor with self-declared expertise is still
 *     listed; they are ranked lower and labelled as such, not hidden.
 *
 * Note what this does not do: it does not predict whether a mentorship will succeed.
 */

export type Availability = 'OPEN' | 'LIMITED' | 'UNAVAILABLE';

export interface MentorExpertise {
  skillSlug: string;
  proficiency: number;
  yearsExperience: number;
  canMentor: boolean;
}

export interface MentorCandidate {
  profileId: string;
  userId: string;
  displayName: string;
  headline: string | null;
  availability: Availability;
  yearsExperience: number;
  /** Current mentee load. */
  activeMenteeCount: number;
  maxMentees: number;
  /** Completed sessions, a proxy for track record. */
  completedSessionCount: number;
  /** Trust level of the mentor's own claims. */
  verificationStatus: string;
  expertise: readonly MentorExpertise[];
}

export interface MenteeNeed {
  userId: string;
  /** Skills the mentee wants to develop. */
  focusSkillSlugs: readonly string[];
  /** Goals the mentorship should serve, by id. */
  goalIds: readonly string[];
  /** Skills the mentee already claims, used to prefer mentors who stretch rather than repeat. */
  existingSkillSlugs: readonly string[];
}

export interface MatchReason {
  kind: 'SKILL_OVERLAP' | 'STRETCH' | 'EXPERIENCE' | 'VERIFIED' | 'TRACK_RECORD';
  detail: string;
  /** How much this contributed, 0–100. */
  weight: number;
}

export interface MentorMatch {
  profileId: string;
  userId: string;
  displayName: string;
  headline: string | null;
  /** 0–100 match quality. Not a probability of anything. */
  matchScore: number;
  reasons: MatchReason[];
  /** Skills this mentor covers that the mentee wants. */
  matchedSkillSlugs: string[];
  /** Skills the mentee wants that nobody covers — reported, never silently dropped. */
  uncoveredSkillSlugs: string[];
  availability: Availability;
  atCapacity: boolean;
  warnings: string[];
}

/**
 * Rank mentors for a mentee.
 *
 * Score is a weighted sum of *named* reasons, so it decomposes exactly like the potential
 * engine's dimensions: a reader can see every contribution and disagree with a specific
 * one rather than with an opaque number.
 */
export function rankMentors(
  need: MenteeNeed,
  candidates: readonly MentorCandidate[],
): MentorMatch[] {
  const matches = candidates.map((candidate) => scoreCandidate(need, candidate));

  // Eligible first, then by score, then by id for a stable order. A tie broken by name
  // would make the list unstable as display names change.
  return matches
    .filter((match) => !match.atCapacity && match.availability !== 'UNAVAILABLE')
    .sort((a, b) => b.matchScore - a.matchScore || a.profileId.localeCompare(b.profileId));
}

/** Every candidate scored, including the ineligible ones, for explaining a short list. */
export function explainAll(
  need: MenteeNeed,
  candidates: readonly MentorCandidate[],
): MentorMatch[] {
  return candidates
    .map((candidate) => scoreCandidate(need, candidate))
    .sort((a, b) => b.matchScore - a.matchScore || a.profileId.localeCompare(b.profileId));
}

function scoreCandidate(need: MenteeNeed, candidate: MentorCandidate): MentorMatch {
  const reasons: MatchReason[] = [];
  const warnings: string[] = [];

  const mentored = candidate.expertise.filter((entry) => entry.canMentor);
  const mentorSlugs = new Set(mentored.map((entry) => entry.skillSlug));

  const matched = need.focusSkillSlugs.filter((slug) => mentorSlugs.has(slug));
  const uncovered = need.focusSkillSlugs.filter((slug) => !mentorSlugs.has(slug));

  if (matched.length > 0) {
    const averageProficiency =
      mentored
        .filter((entry) => need.focusSkillSlugs.includes(entry.skillSlug))
        .reduce((sum, entry) => sum + entry.proficiency, 0) / matched.length;

    reasons.push({
      kind: 'SKILL_OVERLAP',
      detail: `Covers ${matched.length} of ${need.focusSkillSlugs.length} requested skill(s): ${matched.join(', ')} (avg proficiency ${averageProficiency.toFixed(1)}/5).`,
      // 40 is the ceiling: matching is the point of the exercise, but it is not the only
      // thing that makes a good mentor.
      weight: Math.min(40, matched.length * 20 * (averageProficiency / 5)),
    });
  }

  // "Stretch" means the mentor is strong in something adjacent that the mentee does not
  // already have. Helping someone consolidate what they know is still valuable, but it is
  // a weaker match than helping them extend.
  const stretch = [...mentorSlugs].filter((slug) => !need.existingSkillSlugs.includes(slug));
  if (stretch.length > 0 && matched.length > 0) {
    reasons.push({
      kind: 'STRETCH',
      detail: `Offers ${stretch.length} area(s) beyond what you have already recorded.`,
      weight: Math.min(15, stretch.length * 7.5),
    });
  }

  if (candidate.yearsExperience > 0) {
    reasons.push({
      kind: 'EXPERIENCE',
      detail: `${candidate.yearsExperience} year(s) of recorded experience.`,
      // Capped at 20: experience alone is not expertise in the mentee's specific need.
      weight: Math.min(20, candidate.yearsExperience * 2),
    });
  }

  if (isThirdParty(candidate.verificationStatus)) {
    reasons.push({
      kind: 'VERIFIED',
      detail: `Their own claims are ${candidate.verificationStatus.replace(/_/g, ' ').toLowerCase()}.`,
      weight: 15,
    });
  } else {
    // Not a warning: they are simply listed lower. Hiding a capable mentor whose claims
    // nobody has checked would be its own kind of distortion.
    warnings.push('Their own claims are self-reported and have not been checked.');
  }

  if (candidate.completedSessionCount > 0) {
    reasons.push({
      kind: 'TRACK_RECORD',
      detail: `${candidate.completedSessionCount} mentorship session(s) completed.`,
      weight: Math.min(10, candidate.completedSessionCount * 2),
    });
  }

  const matchScore = Math.round(
    Math.min(100, reasons.reduce((sum, reason) => sum + reason.weight, 0)),
  );

  const atCapacity = candidate.activeMenteeCount >= candidate.maxMentees;
  if (atCapacity) {
    warnings.push(`Currently mentoring ${candidate.activeMenteeCount}, at their limit of ${candidate.maxMentees}.`);
  }
  if (candidate.availability === 'LIMITED') {
    warnings.push('Available, but with limited capacity.');
  }
  if (matched.length === 0 && need.focusSkillSlugs.length > 0) {
    warnings.push('Does not cover any of the requested skills.');
  }

  return {
    profileId: candidate.profileId,
    userId: candidate.userId,
    displayName: candidate.displayName,
    headline: candidate.headline,
    matchScore,
    reasons,
    matchedSkillSlugs: matched,
    uncoveredSkillSlugs: uncovered,
    availability: candidate.availability,
    atCapacity,
    warnings,
  };
}

function isThirdParty(status: string): boolean {
  return (
    status === 'DOCUMENT_VERIFIED' ||
    status === 'SOURCE_VERIFIED' ||
    status === 'MENTOR_VERIFIED' ||
    status === 'ORGANIZATION_VERIFIED'
  );
}