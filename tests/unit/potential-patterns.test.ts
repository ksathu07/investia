import { describe, expect, it } from 'vitest';
import {
  classifyPatterns,
  type DimensionScore,
  type EngineInput,
  type PatternContext,
} from '@/server/modules/potential/patterns';

/**
 * Pattern recognition, not ranking.
 *
 * A person can be both a `DEEP_SPECIALIST` and an `EMERGING_CROSS_DISCIPLINARY`, and the
 * output must say what argues *against* each label. A system that only ever finds
 * strengths is not analysing, it is flattering.
 */

const NOW = new Date('2026-06-01T00:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

function emptyInput(): EngineInput {
  return {
    userId: 'user',
    now: NOW,
    projects: [],
    learningActivities: [],
    assessments: [],
    experiences: [],
    education: [],
    skills: [],
    goals: [],
    evidenceCount: 0,
    verifiedEvidenceCount: 0,
  };
}

function score(dimension: string, value: number | null, confidence: DimensionScore['confidence'] = 'MEDIUM'): DimensionScore {
  return {
    dimension: dimension as DimensionScore['dimension'],
    label: dimension,
    score: value,
    confidence,
    evidenceCount: value === null ? 0 : 2,
    formula: [],
    reasoning: '',
    limitations: [],
  };
}

function context(overrides: Partial<PatternContext> = {}): PatternContext {
  return {
    input: emptyInput(),
    scores: [],
    ...overrides,
  };
}

describe('INSUFFICIENT_EVIDENCE is a real answer', () => {
  it('is the only pattern when there is nothing to go on', () => {
    const patterns = classifyPatterns(context());

    expect(patterns).toHaveLength(1);
    expect(patterns[0]?.pattern).toBe('INSUFFICIENT_EVIDENCE');
    expect(patterns[0]?.confidence).toBe('LOW');
  });

  it('is returned instead of a flattering guess', () => {
    // The alternative would be to emit a weak DEEP_SPECIALIST because one skill exists.
    const thin = context({
      scores: [score('technical_capability', 20, 'LOW')],
      input: { ...emptyInput(), evidenceCount: 1, verifiedEvidenceCount: 0 },
    });
    expect(classifyPatterns(thin)[0]?.pattern).toBe('INSUFFICIENT_EVIDENCE');
  });

  it('explains what is missing', () => {
    const patterns = classifyPatterns(context());
    expect(patterns[0]?.reasoning).toMatch(/evidence/i);
    expect(patterns[0]?.matchedEvidence).toEqual([]);
  });
});

describe('recognition is multi-label', () => {
  it('can return more than one pattern', () => {
    // Strong execution plus verified depth across categories: two independent labels, both
    // supported. A system that emits one here is ranking, which is what this must not do.
    const scores = [
      score('technical_capability', 85),
      score('project_execution', 88),
      score('learning_velocity', 90),
      score('project_complexity', 80),
    ];
    const patterns = classifyPatterns(
      context({
        scores,
        input: {
          ...emptyInput(),
          evidenceCount: 12,
          verifiedEvidenceCount: 9,
          skills: [
            { id: 'a', category: 'LANGUAGE', level: 5, yearsExperience: 6, verificationStatus: 'DOCUMENT_VERIFIED', isFeatured: false },
            { id: 'b', category: 'DESIGN', level: 5, yearsExperience: 5, verificationStatus: 'DOCUMENT_VERIFIED', isFeatured: false },
            { id: 'c', category: 'DATA', level: 4, yearsExperience: 4, verificationStatus: 'MENTOR_VERIFIED', isFeatured: false },
          ],
          projects: [
            {
              id: 'p1',
              title: 'Shipped',
              status: 'COMPLETED',
              milestoneCount: 8,
              completedMilestoneCount: 8,
              technologyCount: 6,
              progressPercent: 100,
              lastActivityAt: daysAgo(40),
              startedAt: daysAgo(220),
              completedAt: daysAgo(40),
              memberCount: 2,
              hasMaintainerRole: false,
              verificationStatus: 'MENTOR_VERIFIED',
            },
          ],
        },
      }),
    );

    expect(patterns.length).toBeGreaterThan(1);
    // Never ordered into a single winner: these are labels, not a league table.
    expect(patterns.map((p) => p.pattern)).toContain('HIGH_EXECUTION_HIGH_VELOCITY');
    expect(patterns.map((p) => p.pattern)).toContain('DOMINANT_TECHNICAL');
  });

  it('does not produce a single rank or score', () => {
    const patterns = classifyPatterns(
      context({
        scores: [
          score('technical_capability', 90),
          score('project_execution', 90),
          score('learning_velocity', 90),
        ],
      }),
    );

    for (const pattern of patterns) {
      expect(Object.keys(pattern)).not.toContain('rank');
      expect(Object.keys(pattern)).not.toContain('score');
      expect(Object.keys(pattern)).not.toContain('overall');
    }
  });
});

describe('patterns require evidence, not just a high number', () => {
  const strongButThin = context({
    scores: [
      score('technical_capability', 95, 'LOW'),
      score('project_execution', 95, 'LOW'),
      score('learning_velocity', 95, 'LOW'),
    ],
    input: { ...emptyInput(), evidenceCount: 1, verifiedEvidenceCount: 0 },
  });

  it('refuses a pattern when the evidence base is too thin', () => {
    expect(classifyPatterns(strongButThin)[0]?.pattern).toBe('INSUFFICIENT_EVIDENCE');
  });

  it('recognises high execution once there is a real evidence base', () => {
    const solid = context({
      scores: [
        score('technical_capability', 85),
        score('project_execution', 88),
        score('learning_velocity', 90),
      ],
      input: { ...emptyInput(), evidenceCount: 8, verifiedEvidenceCount: 6 },
    });
    expect(classifyPatterns(solid).map((p) => p.pattern)).toContain(
      'HIGH_EXECUTION_HIGH_VELOCITY',
    );
  });
});

describe('counter-evidence is always reported', () => {
  it('names the dimension that argues against the label', () => {
    const mixed = context({
      scores: [
        score('technical_capability', 88),
        score('project_execution', 85),
        score('learning_velocity', 86),
        // Consistency is the counter-case: a strong record that has stopped.
        score('consistency', 22),
      ],
      input: {
        ...emptyInput(),
        evidenceCount: 9,
        verifiedEvidenceCount: 7,
        learningActivities: [],
        projects: [
          {
            id: 'old',
            title: 'Finished long ago',
            status: 'COMPLETED',
            milestoneCount: 3,
            completedMilestoneCount: 3,
            technologyCount: 2,
            progressPercent: 100,
            lastActivityAt: daysAgo(400),
            startedAt: daysAgo(500),
            completedAt: daysAgo(400),
            memberCount: 1,
            hasMaintainerRole: false,
            verificationStatus: 'DOCUMENT_VERIFIED',
          },
        ],
      },
    });

    const patterns = classifyPatterns(mixed);
    const execution = patterns.find((p) => p.pattern === 'HIGH_EXECUTION_HIGH_VELOCITY');
    expect(execution?.counterEvidence.length).toBeGreaterThan(0);
    expect(execution?.counterEvidence.join(' ')).toMatch(/consistency/i);
  });

  it('gives every pattern a reasoning sentence', () => {
    const scores = [
      score('technical_capability', 90),
      score('project_execution', 85),
      score('learning_velocity', 88),
      score('collaboration', 20),
    ];
    for (const pattern of classifyPatterns(context({ scores }))) {
      expect(pattern.reasoning.length).toBeGreaterThan(10);
    }
  });

  it('does not emit counter-evidence it did not measure', () => {
    // Inventing a weakness is as dishonest as inventing a strength.
    const strengthsOnly = context({
      scores: [
        score('technical_capability', 95),
        score('project_execution', 95),
        score('learning_velocity', 95),
        score('project_complexity', 90),
      ],
      input: { ...emptyInput(), evidenceCount: 12, verifiedEvidenceCount: 10 },
    });

    for (const pattern of classifyPatterns(strengthsOnly)) {
      for (const counter of pattern.counterEvidence) {
        expect(counter).not.toMatch(/undefined|NaN|null/);
      }
    }
  });
});

describe('resilience and specialism', () => {
  it('recognises a resilient rebuilder from a completed project after a failure', () => {
    const rebuilt = context({
      scores: [
        score('project_execution', 75),
        score('adaptability', 72),
        score('improvement_over_time', 78),
      ],
      input: {
        ...emptyInput(),
        evidenceCount: 7,
        verifiedEvidenceCount: 4,
        projects: [
          {
            id: 'failed',
            title: 'First attempt',
            status: 'ABANDONED',
            milestoneCount: 4,
            completedMilestoneCount: 1,
            technologyCount: 3,
            progressPercent: 25,
            lastActivityAt: daysAgo(300),
            startedAt: daysAgo(380),
            completedAt: null,
            memberCount: 1,
            hasMaintainerRole: false,
            verificationStatus: 'SELF_REPORTED',
          },
          {
            id: 'rebuilt',
            title: 'Second attempt, shipped',
            status: 'COMPLETED',
            milestoneCount: 5,
            completedMilestoneCount: 5,
            technologyCount: 3,
            progressPercent: 100,
            lastActivityAt: daysAgo(40),
            startedAt: daysAgo(200),
            completedAt: daysAgo(40),
            memberCount: 1,
            hasMaintainerRole: false,
            verificationStatus: 'MENTOR_VERIFIED',
          },
        ],
      },
    });

    expect(classifyPatterns(rebuilt).map((p) => p.pattern)).toContain('RESILIENT_REBUILDER');
  });

  it('recognises a deep specialist from concentrated verified skill', () => {
    const specialist = context({
      scores: [score('technical_capability', 88), score('project_execution', 80)],
      input: {
        ...emptyInput(),
        evidenceCount: 10,
        verifiedEvidenceCount: 8,
        skills: Array.from({ length: 9 }, (_, i) => ({
          id: `s${i}`,
          category: 'LANGUAGE',
          level: 5,
          yearsExperience: 6,
          verificationStatus: 'DOCUMENT_VERIFIED',
          isFeatured: false,
        })),
      },
    });

    expect(classifyPatterns(specialist).map((p) => p.pattern)).toContain('DEEP_SPECIALIST');
  });

  it('recognises cross-disciplinary spread', () => {
    const crossDisciplinary = context({
      scores: [score('technical_capability', 74), score('adaptability', 80)],
      input: {
        ...emptyInput(),
        evidenceCount: 9,
        verifiedEvidenceCount: 6,
        skills: [
          { id: 'a', category: 'LANGUAGE', level: 4, yearsExperience: 4, verificationStatus: 'DOCUMENT_VERIFIED', isFeatured: false },
          { id: 'b', category: 'DESIGN', level: 4, yearsExperience: 3, verificationStatus: 'DOCUMENT_VERIFIED', isFeatured: false },
          { id: 'c', category: 'DATA', level: 4, yearsExperience: 3, verificationStatus: 'SELF_REPORTED', isFeatured: false },
          { id: 'd', category: 'DOMAIN', level: 4, yearsExperience: 3, verificationStatus: 'DOCUMENT_VERIFIED', isFeatured: false },
        ],
      },
    });

    expect(classifyPatterns(crossDisciplinary).map((p) => p.pattern)).toContain(
      'EMERGING_CROSS_DISCIPLINARY',
    );
  });

  it('recognises steady consistency', () => {
    const steady = context({
      scores: [score('consistency', 82), score('project_execution', 72)],
      input: {
        ...emptyInput(),
        evidenceCount: 8,
        verifiedEvidenceCount: 5,
        learningActivities: Array.from({ length: 12 }, (_, i) => ({
          id: `l${i}`,
          activityType: 'BOOK',
          completed: true,
          hoursLogged: 10,
          progressPercent: 100,
          completedAt: daysAgo(15 * (i + 1)),
          startedAt: daysAgo(15 * (i + 1) + 5),
        })),
        projects: Array.from({ length: 4 }, (_, i) => ({
          id: `p${i}`,
          title: `Steady ${i}`,
          status: 'COMPLETED',
          milestoneCount: 3,
          completedMilestoneCount: 3,
          technologyCount: 2,
          progressPercent: 100,
          lastActivityAt: daysAgo(30 * (i + 1)),
          startedAt: daysAgo(120 * (i + 1)),
          completedAt: daysAgo(30 * (i + 1)),
          memberCount: 1,
          hasMaintainerRole: false,
          verificationStatus: 'SELF_REPORTED',
        })),
      },
    });

    const patterns = classifyPatterns(steady).map((p) => p.pattern);
    expect(patterns).toContain('STEADY_CONSISTENT');
  });

  it('recognises an early-stage profile without overclaiming', () => {
    const early = context({
      scores: [score('learning_velocity', 62), score('project_execution', 58)],
      input: {
        ...emptyInput(),
        evidenceCount: 5,
        verifiedEvidenceCount: 2,
        projects: [
          {
            id: 'new',
            title: 'Just started',
            status: 'IDEA',
            milestoneCount: 1,
            completedMilestoneCount: 0,
            technologyCount: 1,
            progressPercent: 0,
            lastActivityAt: daysAgo(5),
            startedAt: daysAgo(5),
            completedAt: null,
            memberCount: 1,
            hasMaintainerRole: false,
            verificationStatus: 'SELF_REPORTED',
          },
        ],
      },
    });

    expect(classifyPatterns(early).map((p) => p.pattern)).toContain('EARLY_STAGE_PROMISING');
  });

  it('recognises a leadership builder', () => {
    const leader = context({
      scores: [
        score('leadership', 80),
        score('collaboration', 76),
        score('technical_capability', 65),
      ],
      input: {
        ...emptyInput(),
        evidenceCount: 8,
        verifiedEvidenceCount: 6,
        projects: Array.from({ length: 3 }, (_, i) => ({
          id: `lp${i}`,
          title: `Led ${i}`,
          status: 'COMPLETED',
          milestoneCount: 4,
          completedMilestoneCount: 4,
          technologyCount: 3,
          progressPercent: 100,
          lastActivityAt: daysAgo(60),
          startedAt: daysAgo(200),
          completedAt: daysAgo(60),
          memberCount: 6,
          hasMaintainerRole: true,
          verificationStatus: 'DOCUMENT_VERIFIED',
        })),
      },
    });

    expect(classifyPatterns(leader).map((p) => p.pattern)).toContain('LEADERSHIP_BUILDER');
  });
});

describe('determinism', () => {
  it('returns the same patterns for the same input', () => {
    const ctx = context({
      scores: [
        score('technical_capability', 85),
        score('project_execution', 88),
        score('learning_velocity', 90),
      ],
      input: { ...emptyInput(), evidenceCount: 8, verifiedEvidenceCount: 6 },
    });

    expect(JSON.stringify(classifyPatterns(ctx))).toBe(
      JSON.stringify(classifyPatterns(ctx)),
    );
  });
});
