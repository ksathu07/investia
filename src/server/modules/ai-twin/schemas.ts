import { z } from 'zod';

/**
 * HTTP contracts for the AI Twin surface.
 *
 * The read shape is deliberately explicit rather than the raw row: `structuredState` is
 * an open JSONB column, and passing it through unvalidated would make its contents part
 * of the API by accident. Anything the UI reads is declared here.
 */

export const twinResponseSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  contextHash: z.string(),
  headline: z.string().nullable(),
  summary: z.string().nullable(),
  evidenceCount: z.number().int().nonnegative(),
  verifiedEvidenceCount: z.number().int().nonnegative(),
  dataCompleteness: z.number().int().min(0).max(100),
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  /**
   * True when the narrative came from the deterministic offline provider, or when it
   * failed grounding and was withheld.
   *
   * Surfaced rather than hidden: a user deserves to know a summary was assembled
   * mechanically instead of written by a model.
   */
  degraded: z.boolean(),
  generatedAt: z.string(),
  /**
   * The deterministic half of the twin, recomputable from persisted data.
   *
   * Declared explicitly so the UI renders known fields rather than whatever happens to
   * be in the JSONB column.
   */
  structuredState: z.object({
    counts: z.object({
      evidence: z.number().int().nonnegative(),
      verifiedEvidence: z.number().int().nonnegative(),
      projects: z.number().int().nonnegative(),
      archivedProjects: z.number().int().nonnegative(),
      skills: z.number().int().nonnegative(),
      verifiedSkills: z.number().int().nonnegative(),
      education: z.number().int().nonnegative(),
      experiences: z.number().int().nonnegative(),
      goals: z.number().int().nonnegative(),
    }),
    profileCompleteness: z.number().int().min(0).max(100),
    derivedConfidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
    /** Percentage of evidence some third party has checked. */
    verifiedRatio: z.number().int().min(0).max(100),
    activeProjectIds: z.array(z.string().uuid()),
    verifiedSkillNames: z.array(z.string()),
    goalTitles: z.array(z.string()),
    contextHash: z.string(),
  }),
});

export type TwinResponse = z.infer<typeof twinResponseSchema>;

/** The list payload omits the narrative: a version list is for diffing, not reading. */
export const twinVersionSummarySchema = twinResponseSchema
  .pick({ id: true, version: true, contextHash: true, confidence: true, evidenceCount: true, generatedAt: true })
  .extend({
    isCurrent: z.boolean(),
  });

export type TwinVersionSummary = z.infer<typeof twinVersionSummarySchema>;
