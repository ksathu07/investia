import { describe, expect, it } from 'vitest';
import {
  checkMethodGrants,
  deriveTrust,
  highestTrust,
  isAtLeast,
  isThirdPartyVerified,
  isTrustLevel,
  trustRank,
  TRUST_LADDER,
  type LedgerEntry,
} from '@/server/modules/verification/status';

/**
 * The trust ladder.
 *
 * These tests encode the platform's central promise: a checked claim and an
 * unchecked claim must never look the same, and the level must be reconstructable
 * from the ledger alone.
 */

const NOW = new Date('2026-06-01T00:00:00Z');

function entry(overrides: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    decision: 'APPROVED',
    resultingStatus: 'DOCUMENT_VERIFIED',
    revokedAt: null,
    expiresAt: null,
    decidedAt: new Date('2026-05-01T00:00:00Z'),
    ...overrides,
  };
}

describe('ladder ordering', () => {
  it('orders the six levels from weakest to strongest', () => {
    const ranks = TRUST_LADDER.map(trustRank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(trustRank('UNVERIFIED')).toBeLessThan(trustRank('SELF_REPORTED'));
    expect(trustRank('MENTOR_VERIFIED')).toBeLessThan(trustRank('ORGANIZATION_VERIFIED'));
  });

  it('never lets REJECTED count as a level', () => {
    // If REJECTED ranked above anything it would inflate a score.
    expect(trustRank('REJECTED')).toBe(trustRank('UNVERIFIED'));
    expect(isTrustLevel('REJECTED')).toBe(false);
    expect(highestTrust(['REJECTED'])).toBe('UNVERIFIED');
  });

  it('picks the strongest status', () => {
    expect(highestTrust(['SELF_REPORTED', 'MENTOR_VERIFIED', 'DOCUMENT_VERIFIED'])).toBe(
      'MENTOR_VERIFIED',
    );
    expect(highestTrust([])).toBe('UNVERIFIED');
  });

  it('classifies third-party verification correctly', () => {
    expect(isThirdPartyVerified('SELF_REPORTED')).toBe(false);
    expect(isThirdPartyVerified('UNVERIFIED')).toBe(false);
    expect(isThirdPartyVerified('DOCUMENT_VERIFIED')).toBe(true);
    expect(isThirdPartyVerified('ORGANIZATION_VERIFIED')).toBe(true);
  });

  it('supports threshold comparisons', () => {
    expect(isAtLeast('MENTOR_VERIFIED', 'DOCUMENT_VERIFIED')).toBe(true);
    expect(isAtLeast('DOCUMENT_VERIFIED', 'MENTOR_VERIFIED')).toBe(false);
    expect(isAtLeast('REJECTED', 'UNVERIFIED')).toBe(true);
  });
});

describe('deriveTrust', () => {
  it('reports no verification for an empty ledger', () => {
    const derived = deriveTrust([], NOW);
    expect(derived.level).toBe('UNVERIFIED');
    expect(derived.status).toBe('UNVERIFIED');
    expect(derived.rationale).toMatch(/No active verification/);
  });

  it('takes the highest active approval', () => {
    const derived = deriveTrust(
      [
        entry({ resultingStatus: 'DOCUMENT_VERIFIED', decidedAt: new Date('2026-01-01') }),
        entry({ resultingStatus: 'MENTOR_VERIFIED', decidedAt: new Date('2026-03-01') }),
        entry({ resultingStatus: 'SOURCE_VERIFIED', decidedAt: new Date('2026-02-01') }),
      ],
      NOW,
    );

    expect(derived.level).toBe('MENTOR_VERIFIED');
    expect(derived.status).toBe('MENTOR_VERIFIED');
    expect(derived.rationale).toContain('2026-03-01');
  });

  it('ignores revoked approvals', () => {
    const derived = deriveTrust(
      [
        entry({ resultingStatus: 'MENTOR_VERIFIED' }),
        entry({ resultingStatus: 'ORGANIZATION_VERIFIED', revokedAt: new Date('2026-04-01') }),
      ],
      NOW,
    );
    // Revocation must lower the level — this is what makes revocation meaningful.
    expect(derived.level).toBe('MENTOR_VERIFIED');
  });

  it('ignores expired approvals', () => {
    const derived = deriveTrust(
      [entry({ resultingStatus: 'MENTOR_VERIFIED', expiresAt: new Date('2026-01-01') })],
      NOW,
    );
    // A verification that has lapsed is not a verification.
    expect(derived.level).toBe('UNVERIFIED');
  });

  it('counts approvals that have not yet expired', () => {
    const derived = deriveTrust(
      [entry({ resultingStatus: 'MENTOR_VERIFIED', expiresAt: new Date('2026-12-01') })],
      NOW,
    );
    expect(derived.level).toBe('MENTOR_VERIFIED');
  });

  it('lets a newer rejection supersede an older approval for display', () => {
    const derived = deriveTrust(
      [
        entry({ resultingStatus: 'DOCUMENT_VERIFIED', decidedAt: new Date('2026-01-01') }),
        entry({
          decision: 'REJECTED',
          resultingStatus: 'REJECTED',
          decidedAt: new Date('2026-05-01'),
        }),
      ],
      NOW,
    );

    // Showing "verified" while the latest decision was a rejection would mislead.
    expect(derived.status).toBe('REJECTED');
    // The historical level is still reported, so the history is not lost.
    expect(derived.level).toBe('DOCUMENT_VERIFIED');
    expect(derived.rationale).toMatch(/rejection/);
  });

  it('does not let an older rejection override a newer approval', () => {
    const derived = deriveTrust(
      [
        entry({
          decision: 'REJECTED',
          resultingStatus: 'REJECTED',
          decidedAt: new Date('2026-01-01'),
        }),
        entry({ resultingStatus: 'DOCUMENT_VERIFIED', decidedAt: new Date('2026-05-01') }),
      ],
      NOW,
    );
    expect(derived.status).toBe('DOCUMENT_VERIFIED');
  });

  it('ignores NEEDS_INFO entirely — it is not a decision about trust', () => {
    const derived = deriveTrust(
      [entry({ decision: 'NEEDS_INFO', resultingStatus: 'UNVERIFIED' })],
      NOW,
    );
    expect(derived.level).toBe('UNVERIFIED');
    expect(derived.lastRejectedAt).toBeNull();
  });

  it('reports the most recent approval date', () => {
    const derived = deriveTrust(
      [
        entry({ resultingStatus: 'DOCUMENT_VERIFIED', decidedAt: new Date('2026-01-01') }),
        entry({ resultingStatus: 'DOCUMENT_VERIFIED', decidedAt: new Date('2026-04-15') }),
      ],
      NOW,
    );
    expect(derived.lastApprovedAt?.toISOString().slice(0, 10)).toBe('2026-04-15');
  });

  it('is deterministic', () => {
    const entries = [
      entry({ resultingStatus: 'MENTOR_VERIFIED' }),
      entry({ decision: 'REJECTED', resultingStatus: 'REJECTED', decidedAt: new Date('2026-02-01') }),
    ];
    expect(deriveTrust(entries, NOW)).toEqual(deriveTrust(entries, NOW));
  });
});

describe('checkMethodGrants', () => {
  it('allows a method to grant exactly its own level', () => {
    expect(checkMethodGrants('DOCUMENT', 'DOCUMENT_VERIFIED').allowed).toBe(true);
    expect(checkMethodGrants('MENTOR', 'MENTOR_VERIFIED').allowed).toBe(true);
    expect(checkMethodGrants('ORGANIZATION', 'ORGANIZATION_VERIFIED').allowed).toBe(true);
  });

  it('allows a stronger method to grant a lower level', () => {
    // An organization confirming a document exists is still document-grade.
    expect(checkMethodGrants('ORGANIZATION', 'DOCUMENT_VERIFIED').allowed).toBe(true);
  });

  it('refuses to let a weaker method manufacture a stronger level', () => {
    const result = checkMethodGrants('MENTOR', 'ORGANIZATION_VERIFIED');
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/at most/i);
  });

  it('refuses a document review claiming organization verification', () => {
    expect(checkMethodGrants('DOCUMENT', 'ORGANIZATION_VERIFIED').allowed).toBe(false);
    expect(checkMethodGrants('DOCUMENT', 'MENTOR_VERIFIED').allowed).toBe(false);
  });

  it('allows any method to reject', () => {
    for (const method of ['DOCUMENT', 'MENTOR', 'ORGANIZATION', 'ADMIN_REVIEW'] as const) {
      expect(checkMethodGrants(method, 'REJECTED').allowed).toBe(true);
    }
  });

  it('caps admin review below organization verification', () => {
    expect(checkMethodGrants('ADMIN_REVIEW', 'MENTOR_VERIFIED').allowed).toBe(true);
    const tooHigh = checkMethodGrants('ADMIN_REVIEW', 'ORGANIZATION_VERIFIED');
    expect(tooHigh.allowed).toBe(false);
    expect(tooHigh.reason).toMatch(/at most/i);
  });

  it('treats a self-declaration as no stronger than self-reported', () => {
    expect(checkMethodGrants('SELF_DECLARATION', 'SELF_REPORTED').allowed).toBe(true);
    expect(checkMethodGrants('SELF_DECLARATION', 'DOCUMENT_VERIFIED').allowed).toBe(false);
  });
});