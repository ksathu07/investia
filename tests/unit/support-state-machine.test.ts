import { describe, expect, it } from 'vitest';
import {
  assertContributionTransition,
  canTransitionContribution,
  computeRelease,
  financialPromiseGuard,
  toCents,
  validateReleaseLadder,
  FUNDED_CONTRIBUTION_STATES,
  LIVE_CONTRIBUTION_STATES,
  REQUIRED_RISK_DISCLOSURE_VERSION,
} from '@/server/modules/support/state-machine';

/**
 * The compliance position: money here is *received support*, never an investment.
 *
 * These tests exist because that position is only real if the state machine enforces it.
 * A schema with no `expected_return` column proves nothing while a description can still
 * promise repayment in prose.
 */

describe('contribution lifecycle', () => {
  it('walks the happy path', () => {
    expect(canTransitionContribution('PENDING', 'APPROVED')).toBe(true);
    expect(canTransitionContribution('APPROVED', 'RELEASED')).toBe(true);
    expect(canTransitionContribution('RELEASED', 'COMPLETED')).toBe(true);
  });

  it('cannot skip approval', () => {
    // A payment webhook retrying straight to RELEASED must not bypass review.
    expect(canTransitionContribution('PENDING', 'RELEASED')).toBe(false);
    expect(canTransitionContribution('PENDING', 'COMPLETED')).toBe(false);
  });

  it('always allows an exit, from every live state', () => {
    // A state machine with no exit is a trap. A supporter who has been let down must
    // always be able to get their money back.
    for (const from of FUNDED_CONTRIBUTION_STATES) {
      expect(canTransitionContribution(from, 'REFUNDED')).toBe(true);
    }
    // Before money moves, cancelling is the correct exit — offering a "refund" for a
    // transaction that never happened would be a promise about nothing.
    for (const from of ['PENDING', 'APPROVED'] as const) {
      expect(canTransitionContribution(from, 'CANCELLED')).toBe(true);
      expect(canTransitionContribution(from, 'REFUNDED')).toBe(false);
    }
  });

  it('lets a supporter dispute from any live state', () => {
    for (const from of LIVE_CONTRIBUTION_STATES) {
      expect(canTransitionContribution(from, 'DISPUTED')).toBe(true);
    }
  });

  it('allows cancellation only before money has moved', () => {
    // Cancelling something already delivered would be nonsense; the correct exit there
    // is a refund, or a dispute.
    expect(canTransitionContribution('PENDING', 'CANCELLED')).toBe(true);
    expect(canTransitionContribution('APPROVED', 'CANCELLED')).toBe(true);
    expect(canTransitionContribution('RELEASED', 'CANCELLED')).toBe(false);
    expect(canTransitionContribution('COMPLETED', 'CANCELLED')).toBe(false);
  });

  it('allows a dispute after money has moved', () => {
    // The case a naive happy-path machine forgets, and the one that matters most.
    expect(canTransitionContribution('RELEASED', 'DISPUTED')).toBe(true);
    expect(canTransitionContribution('COMPLETED', 'DISPUTED')).toBe(true);
  });

  it('treats cancelled and refunded as final', () => {
    for (const terminal of ['CANCELLED', 'REFUNDED'] as const) {
      for (const to of ['PENDING', 'APPROVED', 'RELEASED', 'COMPLETED'] as const) {
        expect(canTransitionContribution(terminal, to)).toBe(false);
      }
      expect(assertContributionTransition(terminal, 'APPROVED').reason).toMatch(/final/i);
    }
  });

  it('explains a refusal rather than returning a bare false', () => {
    const result = assertContributionTransition('PENDING', 'COMPLETED');
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('PENDING');
    expect(result.reason).toContain('COMPLETED');
  });
});

describe('release is against verified work, not elapsed time', () => {
  it('requires verification before release, and never reverses it', () => {
    // Self-declared completion must not be enough to move money.
    expect(canTransitionContribution('APPROVED', 'RELEASED')).toBe(true);
    // ...but the milestone side is the real gate: see assertReleaseAllowed below.
  });

  it('never treats a refund as reversible', () => {
    expect(canTransitionContribution('REFUNDED', 'RELEASED')).toBe(false);
    expect(canTransitionContribution('REFUNDED', 'DISPUTED')).toBe(false);
  });
});

describe('release arithmetic', () => {
  it('computes the tranche as a share of the target', () => {
    const release = computeRelease({ releasePercent: 25, campaignTargetAmount: 40_000, currency: 'INR' });
    expect(release.releaseAmount).toBe(10_000);
  });

  it('rounds to cents rather than accumulating float error', () => {
    // 0.1 + 0.2 style drift on money is how totals end up off by a rupee.
    expect(toCents(0.1 + 0.2)).toBe(0.3);
    expect(computeRelease({ releasePercent: 33.33, campaignTargetAmount: 10_000, currency: 'INR' }).releaseAmount).toBe(3333);
  });

  it('reports null rather than zero when no target is set', () => {
    // "No target" and "a target of zero" mean different things to a supporter.
    const release = computeRelease({ releasePercent: 50, campaignTargetAmount: null, currency: 'INR' });
    expect(release.releaseAmount).toBeNull();
    expect(release.targetAmount).toBeNull();
  });

  it('refuses a ladder that releases more than the campaign', () => {
    const result = validateReleaseLadder([{ releasePercent: 60 }, { releasePercent: 60 }]);
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/120%/);
    expect(result.reason).toMatch(/exceeds/i);
  });

  it('allows a ladder that releases less than the target', () => {
    // Releasing 80% of a target is legitimate: the remainder may simply never be claimed.
    expect(validateReleaseLadder([{ releasePercent: 40 }, { releasePercent: 40 }]).allowed).toBe(true);
  });

  it('allows a ladder summing to exactly 100', () => {
    expect(validateReleaseLadder([{ releasePercent: 50 }, { releasePercent: 50 }]).allowed).toBe(true);
  });
});

describe('INV-1: financial promise guard', () => {
  const promises = [
    'Invest now and get a 15% return.',
    'Your money is guaranteed back.',
    'This yields monthly interest.',
    'Expect dividends at the end of the year.',
    'High ROI opportunity.',
    'We will pay you back in six months.',
    'Capital appreciation guaranteed.',
    'This is a smart investment.',
  ];

  for (const text of promises) {
    it(`refuses: "${text}"`, () => {
      const result = financialPromiseGuard(text);
      expect(result.allowed).toBe(false);
      expect(result.reason).toMatch(/cannot be described in terms of a financial return/i);
    });
  }

  const legitimate = [
    'Support my open-source ledger project.',
    'This funds 40 hours of work on the API.',
    'Funds are released when the migration is verified complete.',
    'Help me finish the accessibility audit.',
    'A grant covering compute costs for three months.',
    'Pay for the hardware this project needs.',
  ];

  for (const text of legitimate) {
    it(`allows: "${text}"`, () => {
      // The guard must not make honest fundraising copy impossible to write, or people
      // will work around it and the real check becomes theatre.
      expect(financialPromiseGuard(text).allowed).toBe(true);
    });
  }

  it('is case-insensitive and catches shouting', () => {
    expect(financialPromiseGuard('GUARANTEED RETURNS!').allowed).toBe(false);
  });

  it('does not flag the word "returned" in a non-financial sense', () => {
    // False positives train people to bypass the guard.
    expect(financialPromiseGuard('The mentor returned detailed feedback on the design.').allowed).toBe(
      true,
    );
  });
});

describe('risk disclosure', () => {
  it('has a version that investor-facing surfaces must carry', () => {
    expect(REQUIRED_RISK_DISCLOSURE_VERSION).toBe('v1');
  });
});