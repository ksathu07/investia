import { z } from 'zod';
import { isThirdPartyVerified } from '../verification/status';
import type { TrustStatus } from '../verification/status';

/**
 * The grounding check — the safety core of the AI layer.
 *
 * A language model will confidently cite evidence that does not exist. The only defence
 * that actually works is to resolve every reference it returns against the evidence that
 * was really in its context, and to treat anything unresolved as contamination rather
 * than as a formatting problem.
 *
 * The order of operations matters and is deliberate:
 *
 *  1. **Resolve** each proposed reference against the allowed set.
 *  2. **Strip** unresolved references — the claim keeps whatever is real.
 *  3. **Downgrade** confidence if references were dropped. A claim the model was
 *     confident about partly on the strength of a reference that turned out to be
 *     invented is no longer a confident claim.
 *  4. **Reject** a claim left with zero evidence. There is no such thing as an
 *     evidence-free claim in this product; "no evidence" is expressed by returning
 *     nothing, not by returning an unsupported assertion.
 *
 * Every one of those decisions is recorded, so grounding is auditable after the fact
 * rather than being a silent filter.
 */

export const confidenceSchema = z.enum(['LOW', 'MEDIUM', 'HIGH']);
export type Confidence = z.infer<typeof confidenceSchema>;

/** One piece of evidence, as it appears in a model's output. */
export const citedEvidenceSchema = z.object({
  ref: z.string().min(1),
  label: z.string().min(1),
  detail: z.string().optional(),
});
export type CitedEvidence = z.infer<typeof citedEvidenceSchema>;

const potentialDimensionSchema = z.enum([
  'technical_capability',
  'problem_solving',
  'project_execution',
  'consistency',
  'learning_velocity',
  'curiosity',
  'leadership',
  'communication',
  'adaptability',
  'project_complexity',
  'initiative',
  'collaboration',
  'improvement_over_time',
]);
export type PotentialDimension = z.infer<typeof potentialDimensionSchema>;

/**
 * The output contract every AI claim must satisfy (INV-2).
 *
 * Deliberately non-optional: `uncertainty`, `explanation` and `limitations` are what
 * stop a claim reading as a verdict. A schema that made them optional would see them
 * omitted constantly and train the product back toward bare assertions.
 */
export const groundedClaimSchema = z.object({
  claim: z.string().min(1),
  dimension: potentialDimensionSchema.optional(),
  /** 0-100 on the named dimension only. Never a probability of an outcome. */
  score: z.number().int().min(0).max(100).optional(),
  confidence: confidenceSchema,
  evidence: z.array(citedEvidenceSchema),
  uncertainty: z.string().min(1),
  explanation: z.string().min(1),
    limitations: z.array(z.string()),
    nextActions: z
      .array(
        z.object({
          title: z.string().min(1),
          rationale: z.string().min(1),
          effortHours: z.number().positive().optional(),
        }),
      )
      .optional(),
})
  // A score must name what it measures. Allowing `score` without `dimension` would
  // permit a bare number, which reads as a verdict on the person rather than a
  // measurement on a named axis.
  .refine((value) => value.score === undefined || value.dimension !== undefined, {
    path: ['dimension'],
    message: 'A score must name the dimension it measures',
  });
export type GroundedClaim = z.infer<typeof groundedClaimSchema>;

/** Evidence that was actually available to the model. */
export interface AllowedEvidence {
  ref: string;
  label: string;
  detail?: string | undefined;
  /** Trust status of the underlying artefact, used to cap confidence. */
  verificationStatus?: TrustStatus | undefined;
}

export interface GroundingAudit {
  refsProposed: number;
  refsResolved: string[];
  refsDropped: string[];
  claimsRejected: number;
  claimsGrounded: number;
  /** Claims whose confidence was reduced because references vanished. */
  claimsDowngraded: number;
}

export interface GroundingOutcome<T> {
  /** Only claims with at least one resolved reference. Safe to persist. */
  value: T;
  audit: GroundingAudit;
  /** True when nothing survived, which callers should surface rather than hide. */
  empty: boolean;
}

const CONFIDENCE_ORDER = ['LOW', 'MEDIUM', 'HIGH'] as const;

function downgrade(confidence: Confidence): Confidence {
  const index = CONFIDENCE_ORDER.indexOf(confidence);
  return CONFIDENCE_ORDER[Math.max(0, index - 1)] ?? 'LOW';
}

/**
 * Cap confidence by how much of the supporting evidence was actually checked.
 *
 * A claim resting entirely on self-reported material cannot be `HIGH` confidence: the
 * platform's central distinction is between "this person says" and "this was checked",
 * and confidence that ignores that distinction would blur it back into one number.
 */
export function capConfidenceByVerification(
  confidence: Confidence,
  resolved: readonly CitedEvidence[],
  allowed: readonly AllowedEvidence[],
): Confidence {
  if (resolved.length === 0) return 'LOW';
  const byRef = new Map(allowed.map((item) => [item.ref, item]));
  const anyThirdParty = resolved.some((cited) =>
    isThirdPartyVerified(byRef.get(cited.ref)?.verificationStatus ?? 'UNVERIFIED'),
  );
  const capped: Confidence = anyThirdParty ? confidence : downgrade(confidence);
  return capped;
}

/**
 * Resolve, strip, downgrade and reject — in that order.
 *
 * Pure and synchronous so it can be exhaustively tested without a provider, and so the
 * same function guards every claim from every source.
 */
export function groundClaims<T extends { evidence: CitedEvidence[]; confidence: Confidence }>(
  claims: readonly T[],
  allowed: readonly AllowedEvidence[],
): GroundingOutcome<T[]> {
  const allowedByRef = new Map(allowed.map((item) => [item.ref, item]));

  const refsDropped = new Set<string>();
  const refsResolved = new Set<string>();
  let claimsRejected = 0;
  let claimsDowngraded = 0;

  const grounded: T[] = [];

  for (const claim of claims) {
    const surviving: CitedEvidence[] = [];

    for (const cited of claim.evidence) {
      const match = allowedByRef.get(cited.ref);
      if (!match) {
        // Fabricated or simply out of context. Either way it does not survive.
        refsDropped.add(cited.ref);
        continue;
      }
      refsResolved.add(cited.ref);
      // The label is taken from the allowed record, not the model's copy, so the UI can
      // never display a title the model invented for a real reference.
      surviving.push({ ref: cited.ref, label: match.label, detail: match.detail });
    }

    if (surviving.length === 0) {
      claimsRejected += 1;
      continue;
    }

    const next = { ...claim, evidence: surviving };
    if (surviving.length < claim.evidence.length) {
      next.confidence = downgrade(claim.confidence);
      claimsDowngraded += 1;
    }
    next.confidence = capConfidenceByVerification(next.confidence, surviving, allowed);
    grounded.push(next);
  }

  return {
    value: grounded,
    audit: {
      refsProposed: claims.reduce((sum, claim) => sum + claim.evidence.length, 0),
      refsResolved: [...refsResolved],
      refsDropped: [...refsDropped],
      claimsRejected,
      claimsGrounded: grounded.length,
      claimsDowngraded,
    },
    empty: grounded.length === 0,
  };
}
