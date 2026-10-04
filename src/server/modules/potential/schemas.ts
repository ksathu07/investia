import { z } from 'zod';
import { potentialDimensionEnum } from '../../db/schema/enums';

/**
 * HTTP contracts for the potential assessment.
 *
 * `isAdvisory` is in the schema as a literal `true` rather than a boolean the client could
 * set, so the guarantee travels with the payload. There is deliberately no `overallScore`
 * field to validate, because there is no overall score.
 */

/**
 * The dimensions, derived from the database enum's values.
 *
 * Note the `.enumValues`: a Drizzle `pgEnum` is a column-type builder, not a Zod schema,
 * and passing one directly where Zod expects a schema throws at parse time. Deriving from
 * `enumValues` keeps the two in step automatically — a dimension added to the database
 * appears here without anyone remembering to update this file.
 */
export const potentialDimensionSchema = z.enum(potentialDimensionEnum.enumValues);

export const potentialDimensionResponseSchema = z.object({
  dimension: potentialDimensionSchema,
  label: z.string(),
  /** `null` when nothing was measurable. Never `0` for an unmeasured dimension. */
  score: z.number().int().min(0).max(100).nullable(),
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  evidenceCount: z.number().int().nonnegative(),
  /** Every input considered, with its raw value, weight and contribution. */
  formula: z.array(
    z.object({
      input: z.string(),
      rawValue: z.number().nullable(),
      weight: z.number(),
      contribution: z.number(),
    }),
  ),
  reasoning: z.string(),
  limitations: z.array(z.string()),
});

export type PotentialDimensionResponse = z.infer<typeof potentialDimensionResponseSchema>;

export const talentPatternResponseSchema = z.object({
  pattern: z.enum([
    'HIGH_EXECUTION_HIGH_VELOCITY',
    'DEEP_SPECIALIST',
    'DOMINANT_TECHNICAL',
    'LEADERSHIP_BUILDER',
    'RESILIENT_REBUILDER',
    'EMERGING_CROSS_DISCIPLINARY',
    'EARLY_STAGE_PROMISING',
    'STEADY_CONSISTENT',
    'INSUFFICIENT_EVIDENCE',
  ]),
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  matchedEvidence: z.array(z.object({ ref: z.string(), label: z.string() })),
  /** What argues against this label. Always present, sometimes empty. */
  counterEvidence: z.array(z.string()),
  reasoning: z.string(),
});

export type TalentPatternResponse = z.infer<typeof talentPatternResponseSchema>;

export const potentialAssessmentResponseSchema = z.object({
  id: z.string().uuid(),
  engineVersion: z.string(),
  computedAt: z.string(),
  /** Always true. The engine never gates a decision. */
  isAdvisory: z.literal(true),
  overallConfidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  dataCompleteness: z.number().int().min(0).max(100),
  patterns: z.array(talentPatternResponseSchema),
  trajectory: z.object({
    direction: z.enum(['IMPROVING', 'STABLE', 'DECLINING', 'INSUFFICIENT_DATA']),
    windowMonths: z.number().int().positive(),
    dimensionDeltas: z.array(z.object({ dimension: z.string(), delta: z.number() })),
    explanation: z.string(),
  }),
  /** Dimension labels only — never a number, never a verdict. */
  strengths: z.array(z.string()),
  developmentGaps: z.array(z.string()),
  recommendedNextActions: z.array(
    z.object({
      title: z.string(),
      rationale: z.string(),
      dimension: z.string().optional(),
    }),
  ),
  dimensions: z.array(potentialDimensionResponseSchema),
});

export type PotentialAssessmentResponse = z.infer<typeof potentialAssessmentResponseSchema>;
