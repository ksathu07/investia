import { describe, expect, it } from 'vitest';
import {
  explainAllOpportunities,
  rankOpportunities,
  type CandidateProfile,
  type OpportunityRequirement,
} from '@/server/modules/opportunities/matching';

/**
 * A recommendation that cannot be explained is an oracle, and an oracle about a person's
 * employability is the thing this platform is built against. Every test here asserts a
 * reason, a gap, or a limitation — never just a score.
 */

const NOW = new Date('2026-06-01T00:00:00.000Z');
const daysAhead = (days: number) => new Date(NOW.getTime() + days * 86_400_000);

/**
 * Every call pins `NOW`.
 *
 * Left to the default the fixture's June-2026 deadlines sit in the past relative to the
 * wall clock, and every opportunity silently reads as closed. A determinism leak like that
 * produces a test suite that passes on one day and fails on another.
 */
const rank = (
  candidate: CandidateProfile,
  postings: readonly OpportunityRequirement[],
) => rankOpportunities(candidate, postings, NOW);

const explain = (
  candidate: CandidateProfile,
  postings: readonly OpportunityRequirement[],
) => explainAllOpportunities(candidate, postings, NOW);

function opportunity(overrides: Partial<OpportunityRequirement> = {}): OpportunityRequirement {
  return {
    id: 'opp-default',
    title: 'Backend engineer',
    requiredSkillSlugs: ['python', 'sql'],
    preferredSkillSlugs: ['docker'],
    minVerificationLevel: 'UNVERIFIED',
    isRemote: true,
    locations: [],
    deadline: daysAhead(30),
    openingsCount: 1,
    organizationId: null,
    verificationStatus: 'SELF_REPORTED',
    ...overrides,
  };
}

function profile(overrides: Partial<CandidateProfile> = {}): CandidateProfile {
  return {
    userId: 'user-1',
    skillSlugs: ['python', 'sql'],
    verifiedSkillSlugs: [],
    strongestVerification: 'SELF_REPORTED',
    locationRegion: 'Karnataka',
    isRemoteCapable: true,
    evidenceRefsBySkill: {},
    ...overrides,
  };
}

describe('reasons and gaps', () => {
  it('names the skills that matched', () => {
    const matches = rank(profile(), [opportunity()]);
    expect(matches[0]?.matchedSkillSlugs).toEqual(['python', 'sql']);
    const reason = matches[0]?.reasons.find((r) => r.kind === 'REQUIRED_SKILL');
    expect(reason?.detail).toContain('python');
  });

  it('reports missing required skills rather than hiding them', () => {
    const matches = rank(profile({ skillSlugs: ['python'] }), [opportunity()]);

    // An 80 with two missing requirements is a different thing from an 80 with none, and
    // the user has to be able to tell the difference.
    expect(matches[0]?.missingSkillSlugs).toEqual(['sql']);
    expect(matches[0]?.unmetRequirements.join(' ')).toContain('sql');
  });

  it('always states that the score is not a prediction', () => {
    const matches = rank(profile(), [opportunity()]);
    expect(matches[0]?.limitations.join(' ')).toMatch(/not a prediction of success/i);
  });

  it('says so when it rests entirely on self-declaration', () => {
    const matches = rank(profile(), [opportunity()]);
    expect(matches[0]?.limitations.join(' ')).toMatch(/self-declaration/i);
  });
});

describe('verification refines, it does not dominate', () => {
  it('prefers a verified candidate over an unverified one', () => {
    const unverified = profile();
    const verified = profile({
      verifiedSkillSlugs: ['python', 'sql'],
      strongestVerification: 'DOCUMENT_VERIFIED',
      evidenceRefsBySkill: { python: ['ev-1'], sql: ['ev-2'] },
    });

    const ranked = rank(unverified, [opportunity()]);
    const rankedVerified = rank(verified, [opportunity()]);
    expect(rankedVerified[0]?.score).toBeGreaterThan(ranked[0]?.score as number);
  });

  it('never excludes an unverified candidate from a role that asks for none', () => {
    // A platform that told people they cannot apply until somebody verifies them would be
    // a closed shop wearing an open door.
    const matches = rank(profile(), [
      opportunity({ minVerificationLevel: 'UNVERIFIED' }),
    ]);
    expect(matches).toHaveLength(1);
  });

  it('reports an unmet verification requirement instead of penalising the score', () => {
    const matches = rank(profile(), [
      opportunity({ minVerificationLevel: 'MENTOR_VERIFIED' }),
    ]);

    expect(matches[0]?.unmetRequirements.join(' ')).toMatch(/mentor verified/i);
    // A posting that asks for verified evidence must not make an unverified candidate
    // look worse at everything else.
    const demanding = matches[0]?.score as number;
    const relaxed = rank(profile(), [
      opportunity({ minVerificationLevel: 'UNVERIFIED' }),
    ])[0]?.score as number;
    expect(demanding).toBe(relaxed);
  });

  it('treats a rejected claim as no standing at all', () => {
    const matches = rank(profile({ strongestVerification: 'REJECTED' }), [
      opportunity({ minVerificationLevel: 'SELF_REPORTED' }),
    ]);
    expect(matches[0]?.unmetRequirements.join(' ')).toMatch(/strongest is rejected/i);
  });
});

describe('eligibility', () => {
  it('excludes a closed opportunity', () => {
    const matches = rank(profile(), [
      opportunity({ deadline: new Date(NOW.getTime() - 86_400_000) }),
    ]);
    expect(matches).toHaveLength(0);
  });

  it('still explains a closed opportunity when asked', () => {
    const explained = explain(profile(), [
      opportunity({ id: 'closed', deadline: new Date(NOW.getTime() - 86_400_000) }),
    ]);
    expect(explained).toHaveLength(1);
    expect(explained[0]?.eligible).toBe(false);
    expect(explained[0]?.unmetRequirements.join(' ')).toMatch(/closed/i);
  });

  it('excludes an opportunity with no openings', () => {
    const matches = rank(profile(), [opportunity({ openingsCount: 0 })]);
    expect(matches).toHaveLength(0);
  });

  it('does not let a closed role outrank an open one', () => {
    const ranked = rank(profile(), [
      opportunity({ id: 'closed', deadline: new Date(NOW.getTime() - 86_400_000) }),
      opportunity({ id: 'open', requiredSkillSlugs: ['python', 'sql', 'docker'] }),
    ]);
    expect(ranked.map((m) => m.opportunityId)).toEqual(['open']);
  });
});

describe('score bounds and determinism', () => {
  it('never exceeds 100', () => {
    const maximal = opportunity({
      requiredSkillSlugs: ['python', 'sql', 'docker', 'kubernetes'],
      preferredSkillSlugs: ['aws', 'react'],
    });
    const rich = profile({
      skillSlugs: ['python', 'sql', 'docker', 'kubernetes', 'aws', 'react'],
      verifiedSkillSlugs: ['python', 'sql', 'docker', 'kubernetes', 'aws', 'react'],
      strongestVerification: 'ORGANIZATION_VERIFIED',
      evidenceRefsBySkill: {
        python: ['e1'],
        sql: ['e2'],
        docker: ['e3'],
        kubernetes: ['e4'],
        aws: ['e5'],
        react: ['e6'],
      },
    });

    const match = rank(rich, [maximal])[0];
    expect(match?.score).toBeLessThanOrEqual(100);
    expect(match?.score).toBeGreaterThan(0);
  });

  it('does not award 100 from listing skills alone', () => {
    // Claiming every required skill is not the same as being able to do the job.
    const match = rank(profile(), [opportunity()])[0];
    expect(match?.score).toBeLessThan(100);
  });

  it('reports LOW confidence when nothing was measured', () => {
    const match = rank(profile({ skillSlugs: [], verifiedSkillSlugs: [] }), [
      opportunity(),
    ])[0];
    expect(match?.confidence).toBe('LOW');
  });

  it('is deterministic', () => {
    const a = rank(profile(), [opportunity({ id: 'a' }), opportunity({ id: 'b' })]);
    const b = rank(profile(), [opportunity({ id: 'b' }), opportunity({ id: 'a' })]);
    expect(a.map((m) => m.opportunityId)).toEqual(b.map((m) => m.opportunityId));
  });

  it('handles a posting that names no requirements', () => {
    const match = rank(profile(), [
      opportunity({ requiredSkillSlugs: [], preferredSkillSlugs: [] }),
    ])[0];
    expect(match?.limitations.join(' ')).toMatch(/could not be assessed/i);
    expect(match?.confidence).toBe('LOW');
  });
});