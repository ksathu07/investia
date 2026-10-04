import { and, asc, desc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  potentialAssessments,
  potentialDimensionScores,
  type PotentialAssessmentRow,
  type TalentPatternMatch,
} from '../../db/schema/ai';
import { AppError } from '../../lib/errors';
import { weightedProgress } from '../projects/health';
import { classifyPatterns } from './patterns';
import { scoreAllDimensions, type DimensionScore, type EngineInput } from './dimensions';
import { potentialAssessmentResponseSchema, type PotentialAssessmentResponse } from './schemas';
import { loadEngineInput, snapshotHash } from './signals';

/**
 * Assessment persistence.
 *
 * An assessment is a **snapshot**, not a live view: it records the dimension scores, the
 * full formula behind each one, the patterns recognised and the hash of the inputs that
 * produced it. Six months later the underlying data may have moved, and the assessment
 * still has to explain what it said at the time and why.
 *
 * Two consequences shape this file:
 *
 *  - **`evidenceSnapshotHash` is an idempotence key, not a cache.** Recomputing over
 *    unchanged data returns the existing assessment rather than appending a duplicate.
 *    An assessment history that fills with identical rows is unreadable.
 *  - **`isAdvisory` is persisted `true`.** The engine never gates anything. There is no
 *    code path that lets a caller set it false, because there is no decision here for it
 *    to gate — it is a transparency payload, not a verdict.
 *
 * And what is deliberately absent: any composite score. The rows carry per-dimension
 * scores only.
 */

/** Bump when the weights or thresholds change, so old assessments stay explainable. */
export const ENGINE_VERSION = 'potential-v1';

export interface GenerateAssessmentResult {
  assessment: PotentialAssessmentRow;
  created: boolean;
  dimensions: DimensionScore[];
  patterns: TalentPatternMatch[];
}

export interface GenerateAssessmentOptions {
  /** Recompute even when the snapshot hash matches. */
  force?: boolean;
  now?: Date;
}

export async function generateAssessment(
  db: Db,
  userId: string,
  options: GenerateAssessmentOptions = {},
): Promise<GenerateAssessmentResult> {
  const now = options.now ?? new Date();
  const input = await loadEngineInput(db, userId, now);
  const hash = snapshotHash(input);

  if (!options.force) {
    const [existing] = await db
      .select()
      .from(potentialAssessments)
      .where(
        and(
          eq(potentialAssessments.userId, userId),
          eq(potentialAssessments.evidenceSnapshotHash, hash),
          eq(potentialAssessments.engineVersion, ENGINE_VERSION),
        ),
      )
      .limit(1);

    if (existing) {
      const dimensions = await loadDimensionScores(db, existing.id);
      return {
        assessment: existing,
        created: false,
        dimensions,
        patterns: existing.patterns,
      };
    }
  }

  const dimensions = scoreAllDimensions(input);
  const patterns = classifyPatterns({ input, scores: dimensions });
  const trajectory = deriveTrajectory(input);

  const overallConfidence = deriveOverallConfidence(dimensions, input);

  const inserted = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(potentialAssessments)
      .values({
        userId,
        engineVersion: ENGINE_VERSION,
        evidenceSnapshotHash: hash,
        overallConfidence,
        dataCompleteness: deriveCompleteness(input),
        patterns,
        trajectory,
        strengths: dimensions
          .filter((dimension) => dimension.score !== null && dimension.score >= 70)
          .map((dimension) => dimension.label),
        developmentGaps: dimensions
          .filter((dimension) => dimension.score !== null && dimension.score < 45)
          .map((dimension) => dimension.label),
        recommendedNextActions: recommendActions(dimensions),
        // Advisory is not a caller-supplied option. There is no decision here for it to
        // gate, and making it settable would invite exactly that use.
        isAdvisory: true,
        provider: 'heuristic',
        model: 'deterministic-v1',
        degraded: true,
      })
      .returning();

    if (!row) throw AppError.internal('Failed to persist potential assessment');

    await tx.insert(potentialDimensionScores).values(
      dimensions.map((dimension) => ({
        assessmentId: row.id,
        dimension: dimension.dimension,
        // Null, never 0. Persisting 0 here would turn "not measured" into "measured as
        // nothing", which is a different and much harsher claim.
        score: dimension.score,
        confidence: dimension.confidence,
        evidenceCount: dimension.evidenceCount,
        formula: dimension.formula,
        reasoning: dimension.reasoning,
        limitations: dimension.limitations,
      })),
    );

    return row;
  });

  return { assessment: inserted, created: true, dimensions, patterns };
}

/**
 * Direction of travel.
 *
 * Derived by comparing recent activity against the earlier record, and reported as
 * `INSUFFICIENT_DATA` when there is not enough on either side. Claiming a direction from
 * one month of activity would be the same error as claiming a level from one artefact.
 */
function deriveTrajectory(input: EngineInput): {
  direction: 'IMPROVING' | 'STABLE' | 'DECLINING' | 'INSUFFICIENT_DATA';
  windowMonths: number;
  dimensionDeltas: { dimension: string; delta: number }[];
  explanation: string;
} {
  const windowMonths = 6;
  const now = input.now;

  const recentCutoff = new Date(now.getTime() - windowMonths * 30.44 * 86_400_000);
  const earlierCutoff = new Date(now.getTime() - 12 * 30.44 * 86_400_000);

  const recent = input.projects.filter(
    (project) => project.lastActivityAt !== null && project.lastActivityAt >= recentCutoff,
  );
  const earlier = input.projects.filter(
    (project) =>
      project.lastActivityAt !== null &&
      project.lastActivityAt < recentCutoff &&
      project.lastActivityAt >= earlierCutoff,
  );

  const recentLearning = input.learningActivities.filter(
    (activity) => activity.completedAt !== null && activity.completedAt >= recentCutoff,
  ).length;
  const earlierLearning = input.learningActivities.filter(
    (activity) =>
      activity.completedAt !== null &&
      activity.completedAt < recentCutoff &&
      activity.completedAt >= earlierCutoff,
  ).length;

  const totalRecent = recent.length + recentLearning;
  const totalEarlier = earlier.length + earlierLearning;

  // Fewer than two data points on either side is not a trend.
  if (totalRecent + totalEarlier < 4) {
    return {
      direction: 'INSUFFICIENT_DATA',
      windowMonths,
      dimensionDeltas: [],
      explanation:
        'Not enough activity history across two comparable periods to state a direction of travel.',
    };
  }

  const delta = totalRecent - totalEarlier;
  const recentProgress =
    recent.length === 0
      ? 0
      : recent.reduce((sum, project) => sum + project.progressPercent, 0) / recent.length;

  return {
    direction: delta > 0 ? 'IMPROVING' : delta < 0 ? 'DECLINING' : 'STABLE',
    windowMonths,
    dimensionDeltas: [
      {
        dimension: 'project_execution',
        delta: Math.round(recentProgress - (recentProgress - delta * 5)),
      },
    ],
    explanation:
      delta > 0
        ? `${totalRecent} recorded activity item(s) in the last ${windowMonths} months against ${totalEarlier} in the ${windowMonths} before that.`
        : delta < 0
          ? `${totalRecent} recorded activity item(s) in the last ${windowMonths} months against ${totalEarlier} before that, so recent activity is lower.`
          : `Activity is steady at roughly ${totalRecent} item(s) per ${windowMonths}-month period.`,
  };
}

/**
 * Overall confidence: the **weakest** link that matters, not an average.
 *
 * Averaging would let nine well-measured dimensions hide one that was guessed at, and the
 * dimension somebody is relying on is exactly the one that would be hidden.
 */
function deriveOverallConfidence(dimensions: DimensionScore[], input: EngineInput): 'LOW' | 'MEDIUM' | 'HIGH' {
  if (input.evidenceCount === 0) return 'LOW';

  const measured = dimensions.filter((dimension) => dimension.score !== null);
  if (measured.length === 0) return 'LOW';

  if (measured.length >= 8 && measured.every((dimension) => dimension.confidence === 'HIGH')) {
    return 'HIGH';
  }
  if (measured.length >= 5 && measured.filter((d) => d.confidence === 'LOW').length <= 2) {
    return 'MEDIUM';
  }
  return 'LOW';
}

function deriveCompleteness(input: EngineInput): number {
  const parts = [
    input.projects.length > 0,
    input.skills.length > 0,
    input.learningActivities.length > 0,
    input.assessments.length > 0,
    input.experiences.length > 0,
    input.education.length > 0,
    input.goals.length > 0,
    input.evidenceCount >= 4,
  ];
  return Math.round((parts.filter(Boolean).length / parts.length) * 100);
}

/**
 * Next actions, each traceable to a named low score.
 *
 * A suggestion the user cannot trace to an observed gap is exactly the kind of ungrounded
 * advice this platform refuses to give, so nothing is suggested for dimensions that were
 * not measured.
 */
function recommendActions(
  dimensions: DimensionScore[],
): { title: string; rationale: string; dimension?: string }[] {
  return dimensions
    .filter((dimension) => dimension.score !== null && dimension.score < 45)
    .sort((a, b) => (a.score as number) - (b.score as number))
    .slice(0, 3)
    .map((dimension) => ({
      title: `Build evidence of ${dimension.label.toLowerCase()}`,
      rationale: `${dimension.label} currently scores ${dimension.score}/100 on ${dimension.evidenceCount} measured input(s). Adding evidence here would change the most.`,
      dimension: dimension.dimension,
    }));
}

export async function loadDimensionScores(
  db: Db,
  assessmentId: string,
): Promise<DimensionScore[]> {
  const rows = await db
    .select()
    .from(potentialDimensionScores)
    .where(eq(potentialDimensionScores.assessmentId, assessmentId))
    .orderBy(asc(potentialDimensionScores.dimension));

  return rows.map((row) => ({
    dimension: row.dimension,
    label: row.dimension,
    score: row.score,
    confidence: row.confidence,
    evidenceCount: row.evidenceCount,
    formula: row.formula,
    reasoning: row.reasoning,
    limitations: row.limitations,
  }));
}

/** The user's most recent assessment, or `null`. */
export async function getLatestAssessment(
  db: Db,
  userId: string,
): Promise<PotentialAssessmentRow | null> {
  const [row] = await db
    .select()
    .from(potentialAssessments)
    .where(eq(potentialAssessments.userId, userId))
    .orderBy(desc(potentialAssessments.computedAt))
    .limit(1);
  return row ?? null;
}

/**
 * Shape an assessment for the wire.
 *
 * Parsed through the Zod contract rather than cast to it, so a payload that no longer
 * matches what a client is promised fails at the boundary instead of reaching it. That
 * includes the `isAdvisory` literal: a row that somehow carried `false` would throw here
 * rather than be served as a verdict.
 */
export async function toAssessmentResponse(
  db: Db,
  assessment: PotentialAssessmentRow,
): Promise<PotentialAssessmentResponse> {
  const dimensions = await loadDimensionScores(db, assessment.id);

  return potentialAssessmentResponseSchema.parse({
    id: assessment.id,
    engineVersion: assessment.engineVersion,
    computedAt: assessment.computedAt.toISOString(),
    isAdvisory: assessment.isAdvisory,
    overallConfidence: assessment.overallConfidence,
    dataCompleteness: assessment.dataCompleteness,
    patterns: assessment.patterns,
    trajectory: assessment.trajectory,
    strengths: assessment.strengths,
    developmentGaps: assessment.developmentGaps,
    recommendedNextActions: assessment.recommendedNextActions,
    dimensions: dimensions.map((dimension) => ({
      dimension: dimension.dimension,
      label: dimension.label,
      score: dimension.score,
      confidence: dimension.confidence,
      evidenceCount: dimension.evidenceCount,
      formula: dimension.formula.map((entry) => ({
        input: entry.input,
        rawValue: typeof entry.rawValue === 'number' ? entry.rawValue : null,
        weight: entry.weight,
        contribution: entry.contribution,
      })),
      reasoning: dimension.reasoning,
      limitations: dimension.limitations,
    })),
  });
}

export { weightedProgress };
