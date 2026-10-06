import { describe, expect, it } from 'vitest';
import {
  explainAll,
  rankMentors,
  type MentorCandidate,
  type MenteeNeed,
} from '@/server/modules/mentors/matching';

/**
 * Matching must be explainable and must not hide people.
 *
 * Two failure modes are tested against directly: an unexplained rank (an oracle about a
 * person), and a filtered short list that gives the mentee no idea why nobody appeared.
 */

const need: MenteeNeed = {
  userId: 'mentee',
  focusSkillSlugs: ['kubernetes', 'sql'],
  goalIds: ['goal-1'],
  existingSkillSlugs: ['python'],
};

function mentor(overrides: Partial<MentorCandidate> = {}): MentorCandidate {
  return {
    profileId: 'p-default',
    userId: 'u-default',
    displayName: 'Default Mentor',
    headline: null,
    availability: 'OPEN',
    yearsExperience: 5,
    activeMenteeCount: 0,
    maxMentees: 3,
    completedSessionCount: 2,
    verificationStatus: 'SELF_REPORTED',
    expertise: [
      { skillSlug: 'kubernetes', proficiency: 4, yearsExperience: 4, canMentor: true },
      { skillSlug: 'sql', proficiency: 4, yearsExperience: 3, canMentor: true },
    ],
    ...overrides,
  };
}

describe('matching explains itself', () => {
  it('returns named reasons for every suggestion', () => {
    const matches = rankMentors(need, [mentor()]);

    expect(matches).toHaveLength(1);
    const reasons = matches[0]?.reasons ?? [];
    expect(reasons.length).toBeGreaterThan(0);
    for (const reason of reasons) {
      expect(reason.detail.length).toBeGreaterThan(10);
      expect(reason.weight).toBeGreaterThan(0);
    }
    expect(reasons.map((r) => r.kind)).toContain('SKILL_OVERLAP');
  });

  it('names the specific skills that matched', () => {
    const matches = rankMentors(need, [mentor()]);
    expect(matches[0]?.matchedSkillSlugs.sort()).toEqual(['kubernetes', 'sql']);
    const overlap = matches[0]?.reasons.find((r) => r.kind === 'SKILL_OVERLAP');
    expect(overlap?.detail).toContain('kubernetes');
  });

  it('reports skills nobody covers rather than dropping them', () => {
    const narrow = mentor({
      profileId: 'p-narrow',
      expertise: [{ skillSlug: 'kubernetes', proficiency: 4, yearsExperience: 2, canMentor: true }],
    });
    const matches = rankMentors(need, [narrow]);
    // Silently returning a partial match would leave the mentee thinking `sql` was covered.
    expect(matches[0]?.uncoveredSkillSlugs).toEqual(['sql']);
  });
});

describe('capacity and availability', () => {
  it('excludes a mentor who is at their limit', () => {
    const full = mentor({ profileId: 'p-full', activeMenteeCount: 3, maxMentees: 3 });
    expect(rankMentors(need, [full])).toHaveLength(0);
  });

  it('explains why an excluded mentor did not appear', () => {
    const full = mentor({ profileId: 'p-full', activeMenteeCount: 3, maxMentees: 3 });
    const explained = explainAll(need, [full]);

    expect(explained).toHaveLength(1);
    expect(explained[0]?.atCapacity).toBe(true);
    expect(explained[0]?.warnings.join(' ')).toMatch(/at their limit/i);
  });

  it('excludes an unavailable mentor', () => {
    const away = mentor({ profileId: 'p-away', availability: 'UNAVAILABLE' });
    expect(rankMentors(need, [away])).toHaveLength(0);
  });

  it('includes a limited-availability mentor with a warning', () => {
    const limited = mentor({ profileId: 'p-limited', availability: 'LIMITED' });
    const matches = rankMentors(need, [limited]);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.warnings.join(' ')).toMatch(/limited capacity/i);
  });

  it('keeps a mentor whose canMentor flag is false out of the match', () => {
    const inactive = mentor({
      profileId: 'p-inactive',
      expertise: [
        { skillSlug: 'kubernetes', proficiency: 5, yearsExperience: 9, canMentor: false },
        { skillSlug: 'sql', proficiency: 5, yearsExperience: 9, canMentor: false },
      ],
    });
    const matches = rankMentors(need, [inactive]);
    // Their expertise exists but they have opted out of mentoring it.
    expect(matches[0]?.matchedSkillSlugs).toEqual([]);
    expect(matches[0]?.warnings.join(' ')).toMatch(/does not cover/i);
  });
});

describe('verification outranks volume, without hiding', () => {
  it('ranks a verified mentor above an unverified one of equal claim', () => {
    const unverified = mentor({ profileId: 'p-self', userId: 'u-self' });
    const verified = mentor({
      profileId: 'p-verified',
      userId: 'u-verified',
      verificationStatus: 'MENTOR_VERIFIED',
    });

    const ranked = rankMentors(need, [unverified, verified]);
    expect(ranked[0]?.profileId).toBe('p-verified');
  });

  it('still lists an unverified mentor, labelled', () => {
    // Hiding a capable mentor whose claims nobody checked would be its own distortion.
    const ranked = rankMentors(need, [mentor({ verificationStatus: 'SELF_REPORTED' })]);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]?.warnings.join(' ')).toMatch(/self-reported/i);
  });

  it('does not let a long career outweigh missing expertise', () => {
    // Experience is capped deliberately. A 40-year veteran who cannot help with the
    // requested skill is a worse match than a relevant peer.
    const veteran = mentor({
      profileId: 'p-veteran',
      yearsExperience: 40,
      expertise: [{ skillSlug: 'python', proficiency: 5, yearsExperience: 30, canMentor: true }],
    });
    const relevant = mentor({ profileId: 'p-relevant' });

    const ranked = rankMentors(need, [veteran, relevant]);
    expect(ranked[0]?.profileId).toBe('p-relevant');
  });
});

describe('score bounds and determinism', () => {
  it('keeps every score within 0-100', () => {
    const maximal = mentor({
      yearsExperience: 50,
      completedSessionCount: 30,
      verificationStatus: 'ORGANIZATION_VERIFIED',
      expertise: ['kubernetes', 'sql', 'python', 'docker', 'aws'].map((slug) => ({
        skillSlug: slug,
        proficiency: 5,
        yearsExperience: 10,
        canMentor: true,
      })),
    });
    for (const match of explainAll(need, [maximal])) {
      expect(match.matchScore).toBeLessThanOrEqual(100);
      expect(match.matchScore).toBeGreaterThanOrEqual(0);
    }
  });

  it('is deterministic for a tie', () => {
    const a = mentor({ profileId: 'p-a' });
    const b = mentor({ profileId: 'p-b' });
    const first = rankMentors(need, [a, b]).map((m) => m.profileId);
    const second = rankMentors(need, [b, a]).map((m) => m.profileId);
    expect(first).toEqual(second);
  });

  it('returns an empty list rather than a bad suggestion', () => {
    expect(rankMentors(need, [])).toEqual([]);
  });

  it('matches everyone when no specific skills were requested', () => {
    const open: MenteeNeed = { ...need, focusSkillSlugs: [] };
    const matches = rankMentors(open, [mentor()]);
    // No skill overlap is not a reason to exclude somebody when nothing specific was asked.
    expect(matches).toHaveLength(1);
    expect(matches[0]?.matchedSkillSlugs).toEqual([]);
  });
});