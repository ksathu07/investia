import { describe, expect, it } from 'vitest';
import {
  capConfidenceByVerification,
  groundClaims,
  groundedClaimSchema,
  type AllowedEvidence,
  type GroundedClaim,
} from '@/server/modules/ai/grounding';

/**
 * The grounding check is the only thing standing between a hallucinated citation and a
 * user's profile, so it is tested adversarially: the model here is assumed to be lying.
 */

const ALLOWED: AllowedEvidence[] = [
  { ref: 'ev-checked', label: 'Verified certificate', verificationStatus: 'DOCUMENT_VERIFIED' },
  { ref: 'ev-self', label: 'Self-posted link', verificationStatus: 'SELF_REPORTED' },
];

function claim(overrides: Partial<GroundedClaim> = {}): GroundedClaim {
  return {
    claim: 'Shows consistent delivery across three projects.',
    confidence: 'MEDIUM',
    evidence: [{ ref: 'ev-checked', label: 'Verified certificate' }],
    uncertainty: 'Three projects is a small sample.',
    explanation: 'Derived from recorded milestone completion.',
    limitations: ['No employer confirmation.'],
    ...overrides,
  };
}

describe('grounding: fabricated references', () => {
  it('strips a reference that was never in context', () => {
    const result = groundClaims(
      [
        claim({
          evidence: [
            { ref: 'ev-checked', label: 'Verified certificate' },
            { ref: 'ev-invented', label: 'Certificate from a famous company' },
          ],
        }),
      ],
      ALLOWED,
    );

    expect(result.value[0]?.evidence).toHaveLength(1);
    expect(result.value[0]?.evidence[0]?.ref).toBe('ev-checked');
    expect(result.audit.refsDropped).toContain('ev-invented');
  });

  it('rejects a claim resting entirely on invented evidence', () => {
    // The important case: stripping is not enough, because an empty claim that still
    // asserts something is exactly the fabrication we refuse to publish.
    const result = groundClaims(
      [claim({ evidence: [{ ref: 'ev-invented', label: 'Imaginary' }] })],
      ALLOWED,
    );

    expect(result.value).toHaveLength(0);
    expect(result.empty).toBe(true);
    expect(result.audit.claimsRejected).toBe(1);
  });

  it('replaces a model-supplied label with the real one', () => {
    // The reference resolves, but the model renamed it. Display text must come from
    // our data, not from the response.
    const result = groundClaims(
      [claim({ evidence: [{ ref: 'ev-checked', label: 'Certificate from a famous company' }] })],
      ALLOWED,
    );

    expect(result.value[0]?.evidence[0]?.label).toBe('Verified certificate');
  });
});

describe('grounding: confidence', () => {
  it('downgrades a claim that lost references', () => {
    const result = groundClaims(
      [
        claim({
          confidence: 'HIGH',
          evidence: [
            { ref: 'ev-checked', label: 'Verified certificate' },
            { ref: 'ev-invented', label: 'Imaginary' },
          ],
        }),
      ],
      ALLOWED,
    );

    expect(result.value[0]?.confidence).not.toBe('HIGH');
    expect(result.audit.claimsDowngraded).toBe(1);
  });

  it('caps confidence when only self-reported evidence supports the claim', () => {
    // The platform's core distinction: "this person says" is not "this was checked".
    // A confident-sounding note built on unchecked material would blur exactly that.
    const capped = capConfidenceByVerification(
      'HIGH',
      [{ ref: 'ev-self', label: 'Self-posted link' }],
      ALLOWED,
    );
    expect(capped).toBe('MEDIUM');

    const verified = capConfidenceByVerification(
      'HIGH',
      [{ ref: 'ev-checked', label: 'Verified certificate' }],
      ALLOWED,
    );
    expect(verified).toBe('HIGH');
  });

  it('reports LOW confidence for a claim with no verified support at all', () => {
    const result = groundClaims(
      [claim({ evidence: [{ ref: 'ev-self', label: 'Self-posted link' }] })],
      ALLOWED,
    );
    expect(result.value[0]?.confidence).toBe('LOW');
  });
});

describe('grounding: audit and contract', () => {
  it('records what the model proposed versus what survived', () => {
    const result = groundClaims(
      [
        claim({
          evidence: [
            { ref: 'ev-checked', label: 'Verified certificate' },
            { ref: 'ev-ghost-1', label: 'A' },
            { ref: 'ev-ghost-2', label: 'B' },
          ],
        }),
        claim({ evidence: [{ ref: 'ev-ghost-3', label: 'C' }] }),
      ],
      ALLOWED,
    );

    expect(result.audit.refsProposed).toBe(4);
    expect(result.audit.refsResolved).toEqual(['ev-checked']);
    expect(result.audit.refsDropped.sort()).toEqual(['ev-ghost-1', 'ev-ghost-2', 'ev-ghost-3']);
    expect(result.audit.claimsGrounded).toBe(1);
    expect(result.audit.claimsRejected).toBe(1);
  });

  it('requires uncertainty, explanation and limitations to be present', () => {
    // Optional-by-omission would mean the product quietly stops stating uncertainty,
    // which is the failure the whole contract exists to prevent.
    const withoutUncertainty = groundedClaimSchema.safeParse({
      claim: 'x',
      confidence: 'LOW',
      evidence: [],
      explanation: 'y',
      limitations: [],
    });
    expect(withoutUncertainty.success).toBe(false);
  });

  it('accepts a score in range on a named dimension', () => {
    const inRange = groundedClaimSchema.safeParse({
      claim: 'x',
      score: 87,
      dimension: 'project_execution',
      confidence: 'MEDIUM',
      evidence: [{ ref: 'a', label: 'b' }],
      uncertainty: 'u',
      explanation: 'e',
      limitations: [],
    });
    expect(inRange.success).toBe(true);
  });

  it('refuses a score outside 0-100', () => {
    for (const score of [-1, 101, 87.5]) {
      const outOfRange = groundedClaimSchema.safeParse({
        claim: 'x',
        score,
        dimension: 'project_execution',
        confidence: 'MEDIUM',
        evidence: [{ ref: 'a', label: 'b' }],
        uncertainty: 'u',
        explanation: 'e',
        limitations: [],
      });
      expect(outOfRange.success).toBe(false);
    }
  });

  it('rejects an unknown dimension name', () => {
    // A composite "overall_potential" dimension is exactly the verdict this product
    // refuses to produce, so the enum has no such member to select.
    const invented = groundedClaimSchema.safeParse({
      claim: 'x',
      dimension: 'overall_potential',
      confidence: 'LOW',
      evidence: [{ ref: 'a', label: 'b' }],
      uncertainty: 'u',
      explanation: 'e',
      limitations: [],
    });
    expect(invented.success).toBe(false);
  });

  it('refuses a score attached to no dimension', () => {
    // A bare number with no dimension named is a verdict, not a measurement.
    const bare = groundedClaimSchema.safeParse({
      claim: 'x',
      score: 92,
      confidence: 'HIGH',
      evidence: [{ ref: 'a', label: 'b' }],
      uncertainty: 'u',
      explanation: 'e',
      limitations: [],
    });
    expect(bare.success).toBe(false);
  });
});
