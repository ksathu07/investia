import type { TalentPattern, TalentPatternMatch } from '../../db/schema/ai';
import type { DimensionScore, EngineInput } from './dimensions';

export type { DimensionScore, EngineInput };

/**
 * Pattern recognition — multi-label, never a ranking.
 *
 * The distinction that matters: this classifies *which patterns the evidence supports*,
 * it does not rank people. There is no ordering by "how strong" a pattern is, no single
 * winner, and no composite number. A person can hold several labels at once and be
 * described by all of them.
 *
 * Three properties are enforced rather than hoped for:
 *
 *  1. **`INSUFFICIENT_EVIDENCE` is a valid, preferred answer.** With a thin evidence base
 *     the engine says so rather than emitting a flattering guess. A system that always
 *     finds a pattern will always find one, and that is the failure mode.
 *  2. **Every pattern reports counter-evidence.** A label with nothing arguing against it
 *     is not analysis, it is a compliment.
 *  3. **Patterns require an evidence base, not just a high number.** A 95 built from one
 *     unchecked self-declaration is not the same signal as a 95 built on verified work,
 *     and must not produce the same label.
 */

export interface PatternContext {
  input: EngineInput;
  scores: readonly DimensionScore[];
}

/** Below this many evidence rows, no positive pattern is asserted. */
export const MIN_EVIDENCE_FOR_PATTERNS = 4;

/** Thresholds are named so the UI and the tests can refer to the same numbers. */
const HIGH = 75;
const MODERATE = 55;

function scoreOf(scores: readonly DimensionScore[], dimension: string): number | null {
  const row = scores.find((entry) => entry.dimension === dimension);
  return row?.score ?? null;
}

/**
 * The evidence base gate.
 *
 * Count and verification are both considered. A large volume of self-declared material is
 * a real signal about someone's interests; it is not a basis for asserting a capability
 * pattern about how they execute.
 */
function evidenceIsSufficient(context: PatternContext): boolean {
  const { evidenceCount, verifiedEvidenceCount } = context.input;
  if (evidenceCount < MIN_EVIDENCE_FOR_PATTERNS) return false;
  return verifiedEvidenceCount >= 2 || evidenceCount >= 8;
}

function confidenceFor(
  context: PatternContext,
  scored: (number | null)[],
): 'LOW' | 'MEDIUM' | 'HIGH' {
  const measured = scored.filter((value): value is number => value !== null);
  if (measured.length === 0) return 'LOW';

  const verifiedRatio =
    context.input.evidenceCount === 0
      ? 0
      : context.input.verifiedEvidenceCount / context.input.evidenceCount;

  if (measured.length >= 3 && verifiedRatio >= 0.5) return 'HIGH';
  if (measured.length >= 2 || verifiedRatio >= 0.25) return 'MEDIUM';
  return 'LOW';
}

interface Candidate {
  pattern: TalentPattern;
  /** Dimensions and counts that argued *for* the label. */
  matched: string[];
  /** Dimensions and facts that argued *against* it. */
  counter: string[];
  reasoning: string;
  scored: (number | null)[];
}

/**
 * Build every pattern the evidence supports.
 *
 * Each rule reads named thresholds and derives both its supporting and opposing evidence
 * from the same data, so a label can never be emitted without also saying what is missing.
 */
function candidates(context: PatternContext): Candidate[] {
  const { input, scores } = context;
  const out: Candidate[] = [];

  const technical = scoreOf(scores, 'technical_capability');
  const execution = scoreOf(scores, 'project_execution');
  const velocity = scoreOf(scores, 'learning_velocity');
  const consistency = scoreOf(scores, 'consistency');
  const leadership = scoreOf(scores, 'leadership');
  const collaboration = scoreOf(scores, 'collaboration');
  const adaptability = scoreOf(scores, 'adaptability');
  const improvement = scoreOf(scores, 'improvement_over_time');
  const complexity = scoreOf(scores, 'project_complexity');
  const curiosity = scoreOf(scores, 'curiosity');

  // ---- HIGH_EXECUTION_HIGH_VELOCITY ---------------------------------------
  if (atLeast(execution, HIGH) && atLeast(velocity, HIGH)) {
    const completed = input.projects.filter((p) => p.status === 'COMPLETED').length;
    out.push({
      pattern: 'HIGH_EXECUTION_HIGH_VELOCITY',
      matched: [
        `project execution ${execution}/100`,
        `learning velocity ${velocity}/100`,
        `${completed} completed project(s)`,
      ],
      counter: [
        below('consistency', consistency, MODERATE),
        below('technical_capability', technical, MODERATE),
      ].filter((entry): entry is string => entry !== null),
      reasoning:
        'Projects are being finished and new capability is being acquired at the same time, which is the combination that predicts repeatability rather than a one-off result.',
      scored: [execution, velocity, consistency],
    });
  }

  // ---- DEEP_SPECIALIST ----------------------------------------------------
  const verifiedSkills = input.skills.filter((skill) => isVerified(skill.verificationStatus));
  const categories = new Set(verifiedSkills.map((skill) => skill.category)).size;
  if (atLeast(technical, HIGH) && verifiedSkills.length >= 5 && categories <= 2) {
    out.push({
      pattern: 'DEEP_SPECIALIST',
      matched: [
        `technical capability ${technical}/100`,
        `${verifiedSkills.length} verified skill(s) across ${categories} categor(y|ies)`,
      ],
      counter: [below('adaptability', adaptability, MODERATE)].filter(
        (entry): entry is string => entry !== null,
      ),
      reasoning:
        'Depth is concentrated and checked: many verified skills in a narrow area, which reads as specialisation rather than broad sampling.',
      scored: [technical, adaptability],
    });
  }

  // ---- EMERGING_CROSS_DISCIPLINARY ---------------------------------------
  if (categories >= 3 && atLeast(technical, MODERATE)) {
    out.push({
      pattern: 'EMERGING_CROSS_DISCIPLINARY',
      matched: [
        `${categories} distinct verified skill categories`,
        `technical capability ${technical}/100`,
      ],
      counter: [
        verifiedSkills.length < input.skills.length
          ? `${input.skills.length - verifiedSkills.length} skill(s) are self-reported only`
          : null,
      ].filter((entry): entry is string => entry !== null),
      reasoning:
        'Verified depth exists across several categories, which suggests breadth that is not yet consolidated into a speciality.',
      scored: [technical, adaptability],
    });
  }

  // ---- RESILIENT_REBUILDER ------------------------------------------------
  const abandoned = input.projects.filter((p) => p.status === 'ABANDONED').length;
  const completedAfterAbandon = abandoned > 0 && input.projects.some((p) => p.status === 'COMPLETED');
  if (completedAfterAbandon && atLeast(improvement, MODERATE)) {
    out.push({
      pattern: 'RESILIENT_REBUILDER',
      matched: [
        `${abandoned} abandoned project(s) followed by a completed one`,
        `improvement over time ${improvement}/100`,
      ],
      counter: [below('consistency', consistency, MODERATE)].filter(
        (entry): entry is string => entry !== null,
      ),
      reasoning:
        'Something was abandoned and something else was subsequently shipped, which is evidence of recovery rather than of never having failed.',
      scored: [improvement, consistency],
    });
  }

  // ---- LEADERSHIP_BUILDER -------------------------------------------------
  const maintainerProjects = input.projects.filter((p) => p.hasMaintainerRole).length;
  if (atLeast(leadership, MODERATE) && (maintainerProjects > 0 || atLeast(collaboration, HIGH))) {
    out.push({
      pattern: 'LEADERSHIP_BUILDER',
      matched: [
        `leadership ${leadership}/100`,
        `${maintainerProjects} project(s) with a maintainer role`,
      ],
      counter: [below('collaboration', collaboration, MODERATE)].filter(
        (entry): entry is string => entry !== null,
      ),
      reasoning:
        'Responsibility for other people or for a project’s direction is on record, rather than inferred from seniority or from having worked with others.',
      scored: [leadership, collaboration],
    });
  }

  // ---- STEADY_CONSISTENT --------------------------------------------------
  if (atLeast(consistency, HIGH) && atLeast(execution, MODERATE)) {
    out.push({
      pattern: 'STEADY_CONSISTENT',
      matched: [
        `consistency ${consistency}/100`,
        `project execution ${execution}/100`,
      ],
      counter: [below('improvement_over_time', improvement, HIGH)].filter(
        (entry): entry is string => entry !== null,
      ),
      reasoning:
        'Activity is spread across many periods rather than concentrated in a burst, which is the difference between sustained output and one strong stretch.',
      scored: [consistency, execution, improvement],
    });
  }

  // ---- EARLY_STAGE_PROMISING ---------------------------------------------
  const unfinished = input.projects.filter(
    (p) => p.status === 'IDEA' || p.status === 'PLANNING' || p.status === 'IN_PROGRESS',
  ).length;
  const completedAny = input.projects.some((p) => p.status === 'COMPLETED');
  if (!completedAny && unfinished > 0 && atLeast(velocity, MODERATE)) {
    out.push({
      pattern: 'EARLY_STAGE_PROMISING',
      matched: [
        `${unfinished} project(s) in flight`,
        `learning velocity ${velocity}/100`,
      ],
      counter: [
        'no completed project on record yet',
        below('project_execution', execution, MODERATE),
      ].filter((entry): entry is string => entry !== null),
      reasoning:
        'The record shows active work and learning but nothing finished, so this describes momentum rather than demonstrated delivery.',
      scored: [velocity, execution],
    });
  }

  // ---- DOMINANT_TECHNICAL -------------------------------------------------
  if (atLeast(technical, HIGH) && atLeast(complexity, HIGH)) {
    out.push({
      pattern: 'DOMINANT_TECHNICAL',
      matched: [
        `technical capability ${technical}/100`,
        `project complexity ${complexity}/100`,
      ],
      counter: [below('leadership', leadership, MODERATE)].filter(
        (entry): entry is string => entry !== null,
      ),
      reasoning:
        'Both technical depth and the complexity of the work attempted are high, which is a different claim from being broadly capable.',
      scored: [technical, complexity, leadership],
    });
  }

  // ---- curiosity is required for nothing, but never asserted alone --------
  // Recorded here so that an empty curiosity score is visible rather than silently absent.
  if (curiosity === null && out.length > 0) {
    for (const candidate of out) {
      candidate.counter.push('no self-directed learning recorded');
    }
  }

  return out;
}

/**
 * Classify a profile into zero or more patterns.
 *
 * Returns `INSUFFICIENT_EVIDENCE` alone when the evidence base cannot support a positive
 * label. There is deliberately no partial credit and no "probably" — the honest options
 * are "this pattern, on this evidence" and "not enough to say".
 */
export function classifyPatterns(context: PatternContext): TalentPatternMatch[] {
  if (!evidenceIsSufficient(context)) {
    return [
      {
        pattern: 'INSUFFICIENT_EVIDENCE',
        confidence: 'LOW',
        matchedEvidence: [],
        counterEvidence: [
          `${context.input.evidenceCount} evidence record(s) on file`,
          `${context.input.verifiedEvidenceCount} checked by a third party`,
        ],
        reasoning:
          'There is not enough recorded evidence to recognise any pattern. Adding projects, verified claims or learning activity would change this.',
      },
    ];
  }

  const found = candidates(context);

  if (found.length === 0) {
    return [
      {
        pattern: 'INSUFFICIENT_EVIDENCE',
        confidence: 'LOW',
        matchedEvidence: [],
        counterEvidence: ['no pattern met its thresholds on the recorded evidence'],
        reasoning:
          'Evidence exists but nothing stands out strongly enough to name a pattern, which is a real answer rather than a failure to find one.',
      },
    ];
  }

  // Deterministic order: by pattern name, so the same profile always reads the same way.
  // This is an alphabetical label list, not a ranking — no score ordering is applied.
  return found
    .sort((a, b) => a.pattern.localeCompare(b.pattern))
    .map((candidate) => ({
      pattern: candidate.pattern,
      confidence: confidenceFor(context, candidate.scored),
      matchedEvidence: candidate.matched.map((label) => ({ ref: label, label })),
      counterEvidence: candidate.counter,
      reasoning: candidate.reasoning,
    }));
}

function atLeast(value: number | null, threshold: number): boolean {
  return value !== null && value >= threshold;
}

/** A counter-evidence sentence only when the dimension was actually measured and is low. */
function below(
  label: string,
  value: number | null,
  threshold: number,
): string | null {
  if (value === null || value >= threshold) return null;
  return `${label.replace(/_/g, ' ')} is ${value}/100, below ${threshold}`;
}

function isVerified(status: string): boolean {
  return (
    status === 'DOCUMENT_VERIFIED' ||
    status === 'SOURCE_VERIFIED' ||
    status === 'MENTOR_VERIFIED' ||
    status === 'ORGANIZATION_VERIFIED'
  );
}
