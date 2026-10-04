/**
 * The Human Potential Engine — dimensions.
 *
 * This file is the reason the platform is defensible, so the constraints below are stated
 * as rules rather than left as implementation detail:
 *
 *  1. **No composite verdict.** There is deliberately no `overallPotential` score and no
 *     function that reduces the 13 dimensions to one number. A single number about a
 *     person is the thing this product exists to stop producing, and a `TOTAL` constant
 *     would reintroduce it through the back door.
 *  2. **Every score is a documented weighted sum** of measurable signals, and each
 *     contribution is persisted so any score can be recomputed and challenged from stored
 *     data alone.
 *  3. **Grades are one weak, saturating signal** (INV-3). A perfect CGPA moves a dimension
 *     slightly; it cannot out-weigh execution or velocity evidence. The saturation curve
 *     makes 7.1 → 9.4 worth less than the gap it appears to be.
 *  4. **Absence is not zero.** A dimension with no inputs is `null` with `LOW` confidence,
 *     not `0`. Reporting "leadership: 0" for someone who has never been asked to lead is a
 *     measurement that was never made.
 *
 * Pure and synchronous: the same function must produce the same result for the same
 * persisted data, or `evidenceSnapshotHash` is meaningless.
 */

import type { PotentialDimension } from '../../db/schema/ai';

/** One measured signal, normalised to 0–100 before weighting. */
export interface SignalInput {
  /** Stable identifier, persisted in `formula`. */
  id: string;
  /** 0–100, or `null` when the signal could not be measured. */
  value: number | null;
  /** Relative importance within its dimension. Sums to 100 across a dimension. */
  weight: number;
  /** Human-readable explanation of what this input measured. */
  note?: string;
}

/** A persisted, recomputable contribution. One row per signal in `formula`. */
export interface FormulaEntry {
  input: string;
  rawValue: number | string | null;
  weight: number;
  contribution: number;
}

export interface DimensionDefinition {
  dimension: PotentialDimension;
  label: string;
  /** What this dimension does and does not mean. Shown in the UI. */
  description: string;
  /** True when a zero would be an honest measurement rather than an absence. */
  scoreableWithoutEvidence: boolean;
  build: (input: EngineInput) => SignalInput[];
}

export interface ProjectSignal {
  id: string;
  title: string;
  status: string;
  milestoneCount: number;
  completedMilestoneCount: number;
  technologyCount: number;
  /** 0 when no milestones are defined. */
  progressPercent: number;
  lastActivityAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  memberCount: number;
  /** Highest member role other than OWNER, if any. */
  hasMaintainerRole: boolean;
  verificationStatus: string;
}

export interface LearningSignal {
  id: string;
  activityType: string;
  completed: boolean;
  hoursLogged: number;
  progressPercent: number;
  completedAt: Date | null;
  startedAt: Date | null;
}

export interface AssessmentSignal {
  id: string;
  assessmentType: string;
  /** 0–100 normalised, or null when unscored. */
  scorePercent: number | null;
  passed: boolean | null;
  takenAt: Date;
  /** True when somebody other than the candidate administered it. */
  externallyAdministered: boolean;
}

export interface ExperienceSignal {
  id: string;
  experienceType: string;
  /** Months, derived from dates. */
  durationMonths: number | null;
  verificationStatus: string;
}

export interface EducationSignal {
  id: string;
  /** Normalised 0–1, or null when the user chose not to share grades. */
  gradeRatio: number | null;
  verificationStatus: string;
}

export interface SkillSignal {
  id: string;
  category: string;
  level: number;
  yearsExperience: number;
  verificationStatus: string;
  isFeatured: boolean;
}

export interface GoalSignal {
  id: string;
  horizon: string;
  progressPercent: number;
  status: string;
}

export interface EngineInput {
  userId: string;
  now: Date;
  projects: readonly ProjectSignal[];
  learningActivities: readonly LearningSignal[];
  assessments: readonly AssessmentSignal[];
  experiences: readonly ExperienceSignal[];
  education: readonly EducationSignal[];
  skills: readonly SkillSignal[];
  goals: readonly GoalSignal[];
  /** Total evidence rows with their trust levels, for confidence. */
  evidenceCount: number;
  verifiedEvidenceCount: number;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function clamp(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function round(value: number): number {
  return Math.round(value);
}

/**
 * Academic saturation.
 *
 * Deliberately concave and capped low. The gap between 7.1 and 9.4 looks large on paper;
 * on this curve it is worth a few points on a *single* input, which cannot out-weigh
 * completed work. This is INV-3 expressed as maths rather than as a promise.
 *
 * `sqrt` is chosen over a logistic because it is inspectable: a reader can compute
 * `gradeRatio ** 0.5 * ACADEMIC_CAP` by hand and check the result.
 */
export const ACADEMIC_CAP = 6;

export function saturateAcademicSignal(gradeRatio: number | null): number | null {
  if (gradeRatio === null) return null;
  const ratio = Math.max(0, Math.min(1, gradeRatio));
  return clamp(Math.sqrt(ratio) * ACADEMIC_CAP);
}

/**
 * Best grade across education records.
 *
 * The *best* rather than the mean, because a person's record includes coursework they found
 * hard; averaging would measure the difficulty of their chosen modules. It is still one
 * capped, saturating input downstream.
 */
export function medianGradeRatio(input: EngineInput): number | null {
  const ratios = input.education
    .map((record) => record.gradeRatio)
    .filter((ratio): ratio is number => ratio !== null);
  if (ratios.length === 0) return null;
  return ratios.reduce((best, ratio) => Math.max(best, ratio), 0);
}

/** Active (not finished, not abandoned) projects. */
function activeProjects(input: EngineInput): ProjectSignal[] {
  return input.projects.filter(
    (project) => project.status !== 'COMPLETED' && project.status !== 'ABANDONED',
  );
}

function finishedProjects(input: EngineInput): ProjectSignal[] {
  return input.projects.filter((project) => project.status === 'COMPLETED');
}

/* -------------------------------------------------------------------------- */
/* Dimension definitions                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Weights sum to 100 per dimension, so a dimension score is directly comparable across
 * dimensions and any single input can be read as "this much of the score".
 */
export const DIMENSIONS: readonly DimensionDefinition[] = [
  {
    dimension: 'technical_capability',
    label: 'Technical capability',
    description:
      'Breadth and depth of demonstrated technical skill. Self-declared levels count for less than verified ones, because the difference between "I know this" and "this was checked" is the whole point of the platform.',
    scoreableWithoutEvidence: true,
    build: (input) => {
      // Weights sum to 110 and are renormalised over the measured inputs, so the academic
      // term is worth at most ~9% of this dimension. That is the whole point of INV-3.
      const total = input.skills.length;
      const verified = input.skills.filter((skill) => isThirdParty(skill.verificationStatus));
      const averageLevel =
        total === 0 ? null : input.skills.reduce((sum, skill) => sum + skill.level, 0) / total;
      const averageYears =
        total === 0
          ? null
          : input.skills.reduce((sum, skill) => sum + skill.yearsExperience, 0) / total;
      const breadth = total === 0 ? null : clamp((total / 12) * 100);
      const verifiedShare = total === 0 ? null : (verified.length / total) * 100;

      return [
        { id: 'skill_breadth', value: breadth, weight: 30, note: 'Distinct skills recorded' },
        {
          id: 'skill_depth_self_declared',
          value: averageLevel === null ? null : clamp((averageLevel / 5) * 100),
          weight: 30,
          note: 'Average self-declared level',
        },
        {
          id: 'skill_experience_years',
          value: averageYears === null ? null : clamp((averageYears / 8) * 100),
          weight: 20,
          note: 'Average years of experience',
        },
      {
        id: 'skill_verified_share',
        value: verifiedShare,
        weight: 20,
        note: 'Share of skills somebody has checked',
      },
        // INV-3: grades enter as one capped, saturating input here and nowhere else.
        // They cannot reach the other three weights, so no CGPA can out-weigh a
        // demonstrated skill or a checked credential.
        {
          id: 'skill_academic_saturation',
          value: saturateAcademicSignal(medianGradeRatio(input)),
          weight: 10,
          note: 'Academic grades, capped and saturating (weak signal by design)',
        },
      ];
    },
  },

  {
    dimension: 'project_execution',
    label: 'Project execution',
    description:
      'Whether declared work actually got finished. Weighted toward completion over activity, because starting many things is easier than finishing them.',
    scoreableWithoutEvidence: true,
    build: (input) => {
      const projects = input.projects;
      const completed = finishedProjects(input);
      const completionRate = projects.length === 0 ? null : (completed.length / projects.length) * 100;
      const avgProgress =
        projects.length === 0
          ? null
          : projects.reduce((sum, project) => sum + project.progressPercent, 0) / projects.length;
      const verifiedShare =
        projects.length === 0
          ? null
          : (projects.filter((project) => isThirdParty(project.verificationStatus)).length /
              projects.length) *
            100;

      return [
        {
          id: 'execution_completion_rate',
          value: completionRate,
          weight: 45,
          note: 'Share of projects marked complete',
        },
        {
          id: 'execution_mean_progress',
          value: avgProgress,
          weight: 30,
          note: 'Mean order-weighted milestone progress',
        },
        {
          id: 'execution_verified_share',
          value: verifiedShare,
          weight: 25,
          note: 'Share of projects some third party has checked',
        },
      ];
    },
  },

  {
    dimension: 'problem_solving',
    label: 'Problem solving',
    description:
      'Evidence of working through problems rather than around them: assessed results, passed external evaluations, and difficulty reached. Scores and projects count; hours logged do not.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const scored = input.assessments.filter((a) => a.scorePercent !== null);
      const meanScore =
        scored.length === 0
          ? null
          : scored.reduce((sum, a) => sum + (a.scorePercent as number), 0) / scored.length;
      const passRate =
        input.assessments.length === 0
          ? null
          : (input.assessments.filter((a) => a.passed === true).length / input.assessments.length) *
            100;
      const external =
        input.assessments.length === 0
          ? null
          : (input.assessments.filter((a) => a.externallyAdministered).length /
              input.assessments.length) *
            100;

      return [
        {
          id: 'solving_assessment_mean',
          value: meanScore,
          weight: 40,
          note: 'Mean normalised assessment score',
        },
        { id: 'solving_pass_rate', value: passRate, weight: 30, note: 'Share of assessments passed' },
        {
          id: 'solving_external_administration',
          value: external,
          weight: 30,
          note: 'Share administered by somebody else',
        },
      ];
    },
  },

  {
    dimension: 'learning_velocity',
    label: 'Learning velocity',
    description:
      'Rate and breadth of new capability acquired. Recency matters: a skill learned two years ago is less evidence of current velocity than one learned last month.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const activities = input.learningActivities;
      const completed = activities.filter((a) => a.completed);
      const totalHours = activities.reduce((sum, a) => sum + a.hoursLogged, 0);
      const recentCutoff = new Date(input.now.getTime() - 180 * 86_400_000);
      const recent = activities.filter(
        (a) => a.completedAt !== null && a.completedAt >= recentCutoff,
      ).length;
      const breadth = new Set(activities.flatMap((a) => a.activityType)).size;

      return [
        {
          id: 'velocity_completions',
          value: activities.length === 0 ? null : (completed.length / activities.length) * 100,
          weight: 30,
          note: 'Share of learning activities completed',
        },
        {
          id: 'velocity_recent_completions',
          value: recent === 0 ? null : clamp((recent / 6) * 100),
          weight: 35,
          note: 'Activities completed in the last 6 months',
        },
        {
          id: 'velocity_hours',
          value: totalHours === 0 ? null : clamp((totalHours / 200) * 100),
          weight: 15,
          note: 'Total logged learning hours',
        },
        {
          id: 'velocity_breadth',
          value: breadth === 0 ? null : clamp((breadth / 6) * 100),
          weight: 20,
          note: 'Distinct kinds of learning activity',
        },
      ];
    },
  },

  {
    dimension: 'consistency',
    label: 'Consistency',
    description:
      'Sustained activity over time rather than a burst. Measured as the share of recent months with recorded activity, so one productive fortnight cannot read as consistency.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const months = 12;
      const activeMonths = new Set<string>();
      for (const project of activeProjects(input)) {
        const stamp = project.lastActivityAt ?? project.startedAt;
        if (stamp) activeMonths.add(monthKey(stamp));
      }
      for (const activity of input.learningActivities) {
        const stamp = activity.completedAt ?? activity.startedAt;
        if (stamp) activeMonths.add(monthKey(stamp));
      }
      return [
        {
          // `null` when there has been no activity at all. Zero active months means "we
          // looked and found nothing", which is not the same as "they were never active" —
          // and reporting 0 would invent a measurement.
          id: 'consistency_active_months',
          value: activeMonths.size === 0 ? null : (activeMonths.size / months) * 100,
          weight: 70,
          note: 'Share of the last 12 months with recorded activity',
        },
        {
          id: 'consistency_ongoing_projects',
          value:
            input.projects.length === 0 ? null : clamp((activeProjects(input).length / 3) * 100),
          weight: 30,
          note: 'Number of projects currently in flight',
        },
      ];
    },
  },

  {
    dimension: 'curiosity',
    label: 'Curiosity',
    description:
      'Voluntary exploration: self-directed learning, reading and practice that nobody assigned. Counted separately from required training.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const SELF_DIRECTED = new Set(['BOOK', 'TUTORIAL', 'PRACTICE', 'CONFERENCE', 'COURSE']);
      const selfDirected = input.learningActivities.filter((a) =>
        SELF_DIRECTED.has(a.activityType),
      );
      const distinctTitles = new Set(selfDirected.map((a) => a.activityType)).size;

      return [
        {
          id: 'curiosity_self_directed_count',
          value:
            input.learningActivities.length === 0
              ? null
              : (selfDirected.length / input.learningActivities.length) * 100,
          weight: 50,
          note: 'Share of learning that is self-directed',
        },
        {
          id: 'curiosity_breadth',
          value: distinctTitles === 0 ? null : clamp((distinctTitles / 5) * 100),
          weight: 50,
          note: 'Range of self-directed activity kinds',
        },
      ];
    },
  },

  {
    dimension: 'leadership',
    label: 'Leadership',
    description:
      'Evidence of taking responsibility for other people or for a project’s direction. Maintainer roles, team membership and leadership achievements count; popularity does not.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const maintainers = input.projects.filter((project) => project.hasMaintainerRole).length;
      const collaborators = input.projects.reduce((sum, p) => sum + p.memberCount, 0);

      return [
        {
          id: 'leadership_maintainer_roles',
          value: maintainers === 0 ? null : clamp((maintainers / 3) * 100),
          weight: 50,
          note: 'Projects where the user holds a maintainer role',
        },
        {
          id: 'leadership_collaboration',
          value: collaborators === 0 ? null : clamp((collaborators / 8) * 100),
          weight: 50,
          note: 'Total project memberships',
        },
      ];
    },
  },

  {
    dimension: 'communication',
    label: 'Communication',
    description:
      'Evidence of explaining work to other people: written records, published work, and peer or mentor review. Hard to measure from a database, so a sparse score here is expected and is reported as such.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const reviews = input.assessments.filter((a) =>
        ['PEER_REVIEW', 'PROJECT_REVIEW', 'MENTOR_EVALUATION'].includes(a.assessmentType),
      ).length;

      return [
        {
          id: 'communication_review_participation',
          value:
            input.assessments.length === 0 ? null : (reviews / input.assessments.length) * 100,
          weight: 70,
          note: 'Assessments that involved peer or mentor review',
        },
        {
          id: 'communication_documented_goals',
          value:
            input.goals.length === 0 ? null : clamp((input.goals.length / 3) * 100),
          weight: 30,
          note: 'Goals recorded with intent stated',
        },
      ];
    },
  },

  {
    dimension: 'adaptability',
    label: 'Adaptability',
    description:
      'Breadth of context and response to change: varied experience types, working with others, and projects that changed shape.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const experienceTypes = new Set(input.experiences.map((e) => e.experienceType)).size;
      const verifiedExperiences = input.experiences.filter((e) =>
        isThirdParty(e.verificationStatus),
      ).length;
      const collaborativeProjects = input.projects.filter((p) => p.memberCount > 1).length;

      return [
        {
          id: 'adaptability_experience_variety',
          value: experienceTypes === 0 ? null : clamp((experienceTypes / 4) * 100),
          weight: 40,
          note: 'Distinct kinds of experience',
        },
        {
          id: 'adaptability_collaborative_work',
          value:
            input.projects.length === 0
              ? null
              : (collaborativeProjects / input.projects.length) * 100,
          weight: 35,
          note: 'Share of projects worked on with others',
        },
        {
          id: 'adaptability_verified_experience',
          value:
            input.experiences.length === 0
              ? null
              : (verifiedExperiences / input.experiences.length) * 100,
          weight: 25,
          note: 'Share of experience somebody has checked',
        },
      ];
    },
  },

  {
    dimension: 'project_complexity',
    label: 'Project complexity',
    description:
      'How demanding the work was: milestone depth, technology breadth, team size and duration. Complexity is not quality — a large abandoned project scores high here and low on execution, which is correct.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const projects = input.projects;
      const avgMilestones =
        projects.length === 0
          ? null
          : projects.reduce((sum, p) => sum + p.milestoneCount, 0) / projects.length;
      const avgTechnologies =
        projects.length === 0
          ? null
          : projects.reduce((sum, p) => sum + p.technologyCount, 0) / projects.length;
      const avgTeam =
        projects.length === 0
          ? null
          : projects.reduce((sum, p) => sum + p.memberCount, 0) / projects.length;
      const durations = projects
        .map((p) => (p.completedAt && p.startedAt ? monthsBetween(p.startedAt, p.completedAt) : null))
        .filter((value): value is number => value !== null);
      const avgDuration =
        durations.length === 0 ? null : durations.reduce((sum, d) => sum + d, 0) / durations.length;

      return [
        {
          id: 'complexity_milestone_depth',
          value: avgMilestones === null ? null : clamp((avgMilestones / 8) * 100),
          weight: 30,
          note: 'Mean milestones per project',
        },
        {
          id: 'complexity_technology_breadth',
          value: avgTechnologies === null ? null : clamp((avgTechnologies / 6) * 100),
          weight: 25,
          note: 'Mean technologies per project',
        },
        {
          id: 'complexity_team_size',
          value: avgTeam === null ? null : clamp((avgTeam / 5) * 100),
          weight: 20,
          note: 'Mean members per project',
        },
        {
          id: 'complexity_duration',
          value: avgDuration === null ? null : clamp((avgDuration / 12) * 100),
          weight: 25,
          note: 'Mean duration of completed projects',
        },
      ];
    },
  },

  {
    dimension: 'initiative',
    label: 'Initiative',
    description:
      'Starting work without being asked: self-declared projects, self-set goals, and achievements that were not assigned.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      return [
        {
          id: 'initiative_goals',
          value: input.goals.length === 0 ? null : clamp((input.goals.length / 4) * 100),
          weight: 50,
          note: 'Self-set goals recorded',
        },
        {
          id: 'initiative_goal_progress',
          value:
            input.goals.length === 0
              ? null
              : input.goals.reduce((sum, g) => sum + g.progressPercent, 0) / input.goals.length,
          weight: 50,
          note: 'Mean progress against self-set goals',
        },
      ];
    },
  },

  {
    dimension: 'collaboration',
    label: 'Collaboration',
    description:
      'Working with others: project memberships, peer review participation, and shared rather than solo work.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const memberships = input.projects.reduce((sum, p) => sum + p.memberCount, 0);
      const soloProjects = input.projects.filter((p) => p.memberCount <= 1).length;
      const peerReviews = input.assessments.filter(
        (a) => a.assessmentType === 'PEER_REVIEW',
      ).length;

      return [
        {
          id: 'collaboration_memberships',
          value: memberships === 0 ? null : clamp((memberships / 8) * 100),
          weight: 45,
          note: 'Total project memberships',
        },
        {
          id: 'collaboration_multi_member_share',
          value:
            input.projects.length === 0 ? null : ((input.projects.length - soloProjects) / input.projects.length) * 100,
          weight: 35,
          note: 'Share of projects with more than one member',
        },
        {
          id: 'collaboration_peer_reviews',
          value: peerReviews === 0 ? null : clamp((peerReviews / 3) * 100),
          weight: 20,
          note: 'Peer reviews participated in',
        },
      ];
    },
  },

  {
    dimension: 'improvement_over_time',
    label: 'Improvement over time',
    description:
      'Whether the record is getting better. Compares recent activity against earlier activity, so a strong history that has stopped is reported as declining rather than as a strength.',
    scoreableWithoutEvidence: false,
    build: (input) => {
      const ninetyDays = 90 * 86_400_000;
      const recent = input.learningActivities.filter(
        (a) => a.completedAt !== null && a.completedAt >= new Date(input.now.getTime() - ninetyDays),
      ).length;
      const older = input.learningActivities.filter(
        (a) =>
          a.completedAt !== null &&
          a.completedAt < new Date(input.now.getTime() - ninetyDays) &&
          a.completedAt >= new Date(input.now.getTime() - 365 * 86_400_000),
      ).length;

      return [
        {
          id: 'improvement_recent_completions',
          value: recent === 0 && older === 0 ? null : clamp((recent / Math.max(1, recent + older)) * 100),
          weight: 60,
          note: 'Share of the last year’s completions in the last 90 days',
        },
        {
          id: 'improvement_active_projects',
          value: input.projects.length === 0 ? null : clamp((activeProjects(input).length / input.projects.length) * 100),
          weight: 40,
          note: 'Share of projects currently in flight',
        },
      ];
    },
  },
];

function isThirdParty(status: string): boolean {
  return (
    status === 'DOCUMENT_VERIFIED' ||
    status === 'SOURCE_VERIFIED' ||
    status === 'MENTOR_VERIFIED' ||
    status === 'ORGANIZATION_VERIFIED'
  );
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
}

function monthsBetween(from: Date, to: Date): number {
  return Math.max(0, (to.getTime() - from.getTime()) / (30.44 * 86_400_000));
}

/* -------------------------------------------------------------------------- */
/* Scoring                                                                     */
/* -------------------------------------------------------------------------- */

export type Confidence = 'LOW' | 'MEDIUM' | 'HIGH';

export interface DimensionScore {
  dimension: PotentialDimension;
  label: string;
  /**
   * 0–100 on this dimension, or `null` when nothing could be measured.
   *
   * `null` is the honest answer for an empty dimension. Zero would be a measurement that
   * was never taken.
   */
  score: number | null;
  confidence: Confidence;
  evidenceCount: number;
  formula: FormulaEntry[];
  reasoning: string;
  limitations: string[];
}

/**
 * Score one dimension.
 *
 * Two rules do the real work here:
 *
 *  - **Measured inputs are renormalised over what exists.** If only two of four inputs
 *    could be measured, those two are weighted up to fill 100 rather than dragging the
 *    score toward zero. An absent input is not a failing input.
 *  - **Confidence comes from how much was measured**, not from how high the score is.
 *    A 95 built from one unchecked self-declaration is `LOW` confidence, and that has to
 *    be visible or the number misleads.
 */
export function scoreDimension(
  definition: DimensionDefinition,
  input: EngineInput,
  context: { evidenceCount: number; verifiedEvidenceCount: number } = {
    evidenceCount: input.evidenceCount,
    verifiedEvidenceCount: input.verifiedEvidenceCount,
  },
): DimensionScore {
  const signals = definition.build(input);
  const measured = signals.filter((signal) => signal.value !== null);
  const weightAvailable = measured.reduce((sum, signal) => sum + signal.weight, 0);

  const formula: FormulaEntry[] = signals.map((signal) => ({
    input: signal.id,
    rawValue: signal.value === null ? null : round(signal.value),
    weight: signal.value === null ? 0 : signal.weight,
    contribution:
      signal.value === null || weightAvailable === 0
        ? 0
        : round((signal.value * signal.weight) / weightAvailable),
  }));

  const score =
    weightAvailable === 0 ? null : round(formula.reduce((sum, entry) => sum + entry.contribution, 0));

  const confidence = deriveDimensionConfidence(measured.length, signals.length, context);
  const limitations = buildLimitations(definition, measured.length, signals.length, score);

  return {
    dimension: definition.dimension,
    label: definition.label,
    score,
    confidence,
    evidenceCount: measured.length,
    formula,
    reasoning:
      score === null
        ? `No ${definition.label.toLowerCase()} signals were recorded, so nothing is scored.`
        : `${definition.label} scores ${score}/100 from ${measured.length} of ${signals.length} measurable inputs. ${definition.description}`,
    limitations,
  };
}

function deriveDimensionConfidence(
  measuredCount: number,
  totalCount: number,
  context: { evidenceCount: number; verifiedEvidenceCount: number },
): Confidence {
  if (measuredCount === 0) return 'LOW';

  const coverage = measuredCount / totalCount;
  const verifiedRatio =
    context.evidenceCount === 0 ? 0 : context.verifiedEvidenceCount / context.evidenceCount;

  // Coverage first: a dimension with one of four inputs present cannot be HIGH whatever
  // the verification ratio. Then verification, which is the platform's own distinction.
  if (coverage === 1 && verifiedRatio >= 0.5) return 'HIGH';
  if (coverage >= 0.6 || verifiedRatio >= 0.3) return 'MEDIUM';
  return 'LOW';
}

function buildLimitations(
  definition: DimensionDefinition,
  measuredCount: number,
  totalCount: number,
  score: number | null,
): string[] {
  const limitations: string[] = [];

  if (score === null) {
    limitations.push('Nothing was measurable for this dimension, so no score is reported.');
  } else if (measuredCount < totalCount) {
    limitations.push(
      `${totalCount - measuredCount} of ${totalCount} inputs could not be measured and were excluded; weights were rescaled over the remainder.`,
    );
  }

  if (definition.dimension === 'problem_solving') {
    limitations.push(
      'Assessment data is self-reported; a self-scored quiz is weak evidence of problem solving.',
    );
  }
  if (definition.dimension === 'communication') {
    limitations.push(
      'Written communication is barely visible in a structured profile, so this dimension is systematically under-measured.',
    );
  }
  if (definition.dimension === 'project_complexity') {
    limitations.push(
      'Complexity is not quality. A demanding abandoned project scores high here and low on execution.',
    );
  }

  return limitations;
}

/** Every dimension, scored. Never returns a combined total. */
export function scoreAllDimensions(input: EngineInput): DimensionScore[] {
  return DIMENSIONS.map((definition) => scoreDimension(definition, input));
}
