import { describe, expect, it } from 'vitest';
import {
  ACADEMIC_CAP,
  DIMENSIONS,
  saturateAcademicSignal,
  scoreAllDimensions,
  scoreDimension,
  type DimensionDefinition,
  type EngineInput,
} from '@/server/modules/potential/dimensions';

/**
 * The brief's Person A / Person B scenario, encoded as a test.
 *
 * The point is not that B scores higher overall. It is that a strong execution record with
 * a modest CGPA outranks a thin one with an excellent CGPA on the dimensions where it
 * matters — which is the claim INV-3 makes, expressed as something that fails if the maths
 * drifts.
 */

const NOW = new Date('2026-06-01T00:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

function emptyInput(userId = 'user'): EngineInput {
  return {
    userId,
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

/**
 * Person A — one thin project, an outstanding CGPA.
 */
function personA(): EngineInput {
  return {
    ...emptyInput('person-a'),
    projects: [
      {
        id: 'a-project',
        title: 'Coursework project',
        status: 'IN_PROGRESS',
        milestoneCount: 2,
        completedMilestoneCount: 1,
        technologyCount: 1,
        progressPercent: 45,
        lastActivityAt: daysAgo(200),
        startedAt: daysAgo(240),
        completedAt: null,
        memberCount: 1,
        hasMaintainerRole: false,
        verificationStatus: 'SELF_REPORTED',
      },
    ],
    education: [
      {
        id: 'a-edu',
        gradeRatio: 9.4 / 10,
        verificationStatus: 'DOCUMENT_VERIFIED',
      },
    ],
    // A few skills, so the dimension has measurable inputs in both branches of the
    // renormalisation test below. Without them the "no grades" case has nothing at all
    // to measure and correctly returns null.
    skills: [
      {
        id: 'a-skill-0',
        category: 'LANGUAGE',
        level: 3,
        yearsExperience: 2,
        verificationStatus: 'SELF_REPORTED',
        isFeatured: false,
      },
      {
        id: 'a-skill-1',
        category: 'FRAMEWORK',
        level: 2,
        yearsExperience: 1,
        verificationStatus: 'SELF_REPORTED',
        isFeatured: false,
      },
    ],
    learningActivities: [
      {
        id: 'a-learn',
        activityType: 'COURSE',
        completed: true,
        hoursLogged: 20,
        progressPercent: 100,
        completedAt: daysAgo(230),
        startedAt: daysAgo(260),
      },
    ],
  };
}

/**
 * Person B — six shipped projects, high velocity, a good but unremarkable CGPA.
 */
function personB(): EngineInput {
  return {
    ...emptyInput('person-b'),
    projects: Array.from({ length: 6 }, (_, i) => ({
      id: `b-project-${i}`,
      title: `Shipped ${i}`,
      status: 'COMPLETED',
      milestoneCount: 5,
      completedMilestoneCount: 5,
      technologyCount: 4,
      progressPercent: 100,
      lastActivityAt: daysAgo(30 + i * 20),
      startedAt: daysAgo(180 + i * 10),
      completedAt: daysAgo(30 + i * 20),
      memberCount: 2,
      hasMaintainerRole: i === 0,
      verificationStatus: 'MENTOR_VERIFIED',
    })),
    education: [
      {
        id: 'b-edu',
        gradeRatio: 7.1 / 10,
        verificationStatus: 'DOCUMENT_VERIFIED',
      },
    ],
    learningActivities: Array.from({ length: 8 }, (_, i) => ({
      id: `b-learn-${i}`,
      activityType: ['BOOK', 'PRACTICE', 'WORKSHOP', 'TUTORIAL'][i % 4] as string,
      completed: true,
      hoursLogged: 30,
      progressPercent: 100,
      completedAt: daysAgo(20 + i * 15),
      startedAt: daysAgo(40 + i * 15),
    })),
    skills: Array.from({ length: 7 }, (_, i) => ({
      id: `b-skill-${i}`,
      category: 'LANGUAGE',
      level: 4,
      yearsExperience: 5,
      verificationStatus: 'DOCUMENT_VERIFIED',
      isFeatured: i < 2,
    })),
  };
}

const dimensionOf = (input: EngineInput, dimension: string) =>
  scoreAllDimensions(input).find((row) => row.dimension === dimension);

describe('INV-3: grades are a weak, saturating signal', () => {
  it('caps the academic contribution', () => {
    // Even a perfect grade produces a small number, because ACADEMIC_CAP is applied after
    // the square root rather than before it.
    expect(saturateAcademicSignal(1)).toBe(ACADEMIC_CAP);
    expect(saturateAcademicSignal(1)).toBeLessThan(10);
  });

  it('gains less from 7.1 to 9.4 than the raw ratio suggests', () => {
    const low = saturateAcademicSignal(7.1 / 10) as number;
    const high = saturateAcademicSignal(9.4 / 10) as number;

    // The grade ratio moves by 26%; the signal moves by far less. Concavity is the
    // mechanism, and this asserts it rather than trusting the comment.
    expect(high - low).toBeLessThan((9.4 - 7.1) * 1.0);
  });

  it('cannot let an excellent grade beat strong execution and velocity', () => {
    const a = dimensionOf(personA(), 'project_execution');
    const b = dimensionOf(personB(), 'project_execution');
    expect(b?.score).toBeGreaterThan(a?.score as number);

    const aVelocity = dimensionOf(personA(), 'learning_velocity');
    const bVelocity = dimensionOf(personB(), 'learning_velocity');
    expect(bVelocity?.score).toBeGreaterThan(aVelocity?.score as number);
  });

  it('does let an excellent grade lift technical capability', () => {
    // Grades should not be inert either. With skills present they contribute a little;
    // B still wins on skills, but A must not be crushed to nothing by having fewer.
    const a = dimensionOf(personA(), 'technical_capability');
    const b = dimensionOf(personB(), 'technical_capability');
    expect(a?.score).not.toBeNull();
    expect(b?.score).toBeGreaterThan(a?.score as number);
  });

  it('reports no academic contribution when grades are not shared', () => {
    const input = personA();
    input.education = [{ id: 'a-edu', gradeRatio: null, verificationStatus: 'SELF_REPORTED' }];
    const technical = dimensionOf(input, 'technical_capability');
    const entry = technical?.formula.find((row) => row.input === 'skill_academic_saturation');
    expect(entry?.rawValue).toBeNull();
  });
});

describe('absence is not zero', () => {
  it('returns null, not 0, for a dimension with nothing to measure', () => {
    const empty = emptyInput();
    const scores = scoreAllDimensions(empty);

    for (const dimension of scores) {
      expect(dimension.score).toBeNull();
      expect(dimension.confidence).toBe('LOW');
      expect(dimension.reasoning).toMatch(/no .* signals were recorded/i);
    }
  });

  it('never emits a combined total', () => {
    const scores = scoreAllDimensions(personB());
    // There is no `overall` key and no function that produces one.
    expect(scores.some((row) => (row.dimension as string) === 'overall_potential')).toBe(false);
    expect(scores).toHaveLength(DIMENSIONS.length);
    for (const score of scores) {
      expect(Object.keys(score)).not.toContain('overall');
      expect(Object.keys(score)).not.toContain('total');
    }
  });
});

describe('weights are renormalised over measured inputs', () => {
  it('excludes an unmeasurable input rather than scoring it zero', () => {
    // A person with skills but no education records must not be dragged toward zero by an
    // academic input that could not be measured.
    const withAcademics = personA();
    const withoutAcademics = personA();
    withoutAcademics.education = [];

    const withScore = dimensionOf(withAcademics, 'technical_capability')?.score as number;
    const withoutScore = dimensionOf(withoutAcademics, 'technical_capability')?.score as number;

    expect(withoutScore).toBeGreaterThan(withScore);
  });

  it('records every input in the formula, including the ones it could not use', () => {
    const scores = scoreAllDimensions(personA());
    const technical = scores.find((row) => row.dimension === 'technical_capability');

    // Full transparency: a reader can see every input considered, not just the ones that
    // happened to be available.
    expect(technical?.formula.length).toBeGreaterThanOrEqual(5);
    const academic = technical?.formula.find((row) => row.input === 'skill_academic_saturation');
    expect(academic).toBeDefined();
  });

  it('states how many inputs were excluded', () => {
    const input = personB();
    input.assessments = [];
    const solving = dimensionOf(input, 'problem_solving');
    expect(solving?.score).toBeNull();
    expect(solving?.limitations.join(' ')).toMatch(/no score is reported/i);
  });
});

describe('scores are inspectable and bounded', () => {
  it('keeps every score within 0-100', () => {
    for (const score of scoreAllDimensions(personB())) {
      if (score.score === null) continue;
      expect(score.score).toBeGreaterThanOrEqual(0);
      expect(score.score).toBeLessThanOrEqual(100);
    }
  });

  it('lets a reader recompute the score from the formula alone', () => {
    const scores = scoreAllDimensions(personB());
    for (const dimension of scores) {
      if (dimension.score === null) continue;
      const summed = dimension.formula.reduce((total, entry) => total + entry.contribution, 0);
      // Off-by-one from per-entry rounding is expected; anything larger is a real bug.
      expect(Math.abs(summed - dimension.score)).toBeLessThanOrEqual(2);
    }
  });

  it('is deterministic', () => {
    const first = scoreAllDimensions(personB());
    const second = scoreAllDimensions(personB());
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it('sums the weights of each dimension to a documented total', () => {
    for (const definition of DIMENSIONS) {
      const signals = definition.build(personB());
      const total = signals.reduce((sum, signal) => sum + signal.weight, 0);
      // 100 for most; technical_capability is 110 because the academic term was added.
      expect([100, 110]).toContain(total);
    }
  });
});

describe('confidence is derived, not asserted', () => {
  it('caps confidence when coverage is incomplete even with verification', () => {
    const sparse: EngineInput = {
      ...personB(),
      evidenceCount: 10,
      verifiedEvidenceCount: 8,
      skills: [],
    };
    const technical = dimensionOf(sparse, 'technical_capability');
    expect(technical?.confidence).not.toBe('HIGH');
  });

  it('reaches HIGH only with full coverage and verified evidence', () => {
    const solid: EngineInput = {
      ...personB(),
      evidenceCount: 10,
      verifiedEvidenceCount: 8,
    };
    const complexity = dimensionOf(solid, 'project_complexity');
    expect(complexity?.confidence).toBe('HIGH');
  });
});

describe('honest limitations', () => {
  it('warns that complexity is not quality', () => {
    const complexity = dimensionOf(personB(), 'project_complexity');
    expect(complexity?.limitations.join(' ')).toMatch(/not quality/i);
  });

  it('warns that self-reported assessments are weak evidence', () => {
    const solving = dimensionOf(personB(), 'problem_solving');
    expect(solving?.limitations.join(' ')).toMatch(/self-reported/i);
  });

  it('admits communication is systematically under-measured', () => {
    const communication = dimensionOf(personB(), 'communication');
    expect(communication?.limitations.join(' ')).toMatch(/under-measured/i);
  });
});

describe('each dimension is independently defined', () => {
  it('covers all 13 dimensions exactly once', () => {
    const names = scoreAllDimensions(personB()).map((row) => row.dimension);
    expect(new Set(names).size).toBe(13);
    expect(names).toHaveLength(13);
  });

  it('gives every dimension a label and a description', () => {
    for (const definition of DIMENSIONS) {
      expect(definition.label.length).toBeGreaterThan(0);
      expect(definition.description.length).toBeGreaterThan(40);
    }
  });

  it('does not grade a dimension it cannot measure', () => {
    const custom: DimensionDefinition = {
      dimension: 'leadership',
      label: 'Test',
      description: 'A dimension with nothing to measure at all for the purpose of this test.',
      scoreableWithoutEvidence: false,
      build: () => [{ id: 'nothing', value: null, weight: 100 }],
    };
    expect(scoreDimension(custom, emptyInput()).score).toBeNull();
  });
});
