import { describe, expect, it } from 'vitest';
import {
  computeProjectHealth,
  weightedProgress,
  type MilestoneSnapshot,
} from '@/server/modules/projects/health';
import type { ProjectState } from '@/server/modules/projects/state-machine';

/**
 * Project health.
 *
 * The behaviours asserted here are the difference between "your project is behind"
 * and "milestone M4 is 65% with no update in five weeks". The first is discouraging
 * and unactionable; the second is a next step.
 */

const NOW = new Date('2026-06-01T00:00:00Z');

function milestone(
  overrides: Partial<MilestoneSnapshot> & { title: string; orderIndex: number },
): MilestoneSnapshot {
  return {
    id: `m${overrides.orderIndex}`,
    status: 'PLANNED',
    progressPercent: 0,
    dueOn: null,
    updatedAt: new Date('2026-05-30T00:00:00Z'),
    ...overrides,
  };
}

const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * 86_400_000);

describe('weightedProgress', () => {
  it('returns 0 for a project with no milestones', () => {
    expect(weightedProgress([])).toBe(0);
  });

  it('is 100 only when every milestone is at 100', () => {
    const milestones = [
      milestone({ title: 'a', orderIndex: 0, progressPercent: 100 }),
      milestone({ title: 'b', orderIndex: 1, progressPercent: 100 }),
    ];
    expect(weightedProgress(milestones)).toBe(100);
  });

  it('weights later milestones more heavily than earlier ones', () => {
    // First milestone done, second not started.
    // Flat average would say 50%; order weighting must say less, because finishing
    // the last milestone is harder than starting the first.
    const flat = weightedProgress([
      milestone({ title: 'a', orderIndex: 0, progressPercent: 100 }),
      milestone({ title: 'b', orderIndex: 1, progressPercent: 0 }),
    ]);
    expect(flat).toBeLessThan(50);

    // First two of three done: 66.7% flat, lower under order weighting.
    const earlyDone = weightedProgress([
      milestone({ title: 'a', orderIndex: 0, progressPercent: 100 }),
      milestone({ title: 'b', orderIndex: 1, progressPercent: 100 }),
      milestone({ title: 'c', orderIndex: 2, progressPercent: 0 }),
    ]);
    expect(earlyDone).toBeLessThan(67);
  });
});

describe('computeProjectHealth', () => {
  it('reports NOT_STARTED (not AT_RISK) for a brand-new project', () => {
    const result = computeProjectHealth({
      status: 'IDEA',
      milestones: [milestone({ title: 'Research', orderIndex: 0 })],
      lastActivityAt: daysAgo(0),
      now: NOW,
    });

    expect(result.health).toBe('NOT_STARTED');
    expect(result.healthScore).toBe(0);
    expect(result.progressPercent).toBe(0);
  });

  it('explains when there is nothing to measure', () => {
    const result = computeProjectHealth({
      status: 'IDEA',
      milestones: [],
      lastActivityAt: null,
      now: NOW,
    });
    expect(result.explanations.join(' ')).toMatch(/no milestones/i);
  });

  it('reports ON_TRACK when milestones are moving', () => {
    const result = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'Research', orderIndex: 0, status: 'COMPLETE', progressPercent: 100 }),
        milestone({ title: 'MVP', orderIndex: 1, status: 'IN_PROGRESS', progressPercent: 60 }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    expect(result.health).toBe('ON_TRACK');
    expect(result.completedMilestones).toBe(1);
    expect(result.progressPercent).toBeGreaterThan(0);
  });

  it('reports AT_RISK and names the stalled milestone', () => {
    const result = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'Research', orderIndex: 0, status: 'COMPLETE', progressPercent: 100 }),
        milestone({
          title: 'Testing',
          orderIndex: 1,
          status: 'IN_PROGRESS',
          progressPercent: 65,
          updatedAt: daysAgo(40),
        }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    expect(result.health).toBe('AT_RISK');
    const stalled = result.insights.find((i) => i.message.includes('Testing'));
    expect(stalled).toBeDefined();
    expect(stalled?.message).toMatch(/40 days/);
  });

  it('reports BLOCKED and names the blocking milestone', () => {
    const result = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'Research', orderIndex: 0, status: 'COMPLETE', progressPercent: 100 }),
        milestone({ title: 'Deployment', orderIndex: 1, status: 'BLOCKED', progressPercent: 30 }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    expect(result.health).toBe('BLOCKED');
    expect(result.blockedMilestones).toBe(1);
    expect(result.insights.some((i) => i.message.includes('Deployment') && i.severity === 'CRITICAL')).toBe(
      true,
    );
  });

  it('flags an overdue milestone', () => {
    const result = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({
          title: 'Prototype',
          orderIndex: 0,
          status: 'IN_PROGRESS',
          progressPercent: 20,
          dueOn: daysAgo(10),
        }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    expect(result.insights.some((i) => i.message.includes('due date'))).toBe(true);
  });

  it('penalises a blocker at equal progress', () => {
    // The property the score promises: at the same progress, a blocked milestone
    // costs points. (It would be wrong for a 95%-complete project with one blocker to
    // score below a 33%-complete one — that comparison is not what the score means.)
    const withBlocker = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'a', orderIndex: 0, status: 'COMPLETE', progressPercent: 100 }),
        milestone({ title: 'b', orderIndex: 1, status: 'BLOCKED', progressPercent: 50 }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    const withoutBlocker = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'a', orderIndex: 0, status: 'COMPLETE', progressPercent: 100 }),
        milestone({ title: 'b', orderIndex: 1, status: 'IN_PROGRESS', progressPercent: 50 }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    expect(withBlocker.progressPercent).toBe(withoutBlocker.progressPercent);
    expect(withBlocker.healthScore).toBeLessThan(withoutBlocker.healthScore);
    expect(withBlocker.health).toBe('BLOCKED');
    expect(withoutBlocker.health).toBe('ON_TRACK');
  });

  it('penalises a stalled milestone at equal progress', () => {
    const stalled = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'a', orderIndex: 0, status: 'IN_PROGRESS', progressPercent: 50, updatedAt: daysAgo(60) }),
      ],
      lastActivityAt: daysAgo(60),
      now: NOW,
    });

    const moving = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'a', orderIndex: 0, status: 'IN_PROGRESS', progressPercent: 50, updatedAt: daysAgo(1) }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    expect(stalled.progressPercent).toBe(moving.progressPercent);
    expect(stalled.healthScore).toBeLessThan(moving.healthScore);
  });

  it('always names a concrete next action derived from the plan', () => {
    const result = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'Research', orderIndex: 0, status: 'COMPLETE', progressPercent: 100 }),
        milestone({ title: 'MVP', orderIndex: 1, status: 'IN_PROGRESS', progressPercent: 40 }),
        milestone({ title: 'Deploy', orderIndex: 2, status: 'PLANNED', progressPercent: 0 }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    // The next step is the first unfinished milestone, not a generic suggestion.
    expect(result.nextAction?.message).toContain('MVP');
    expect(result.nextAction?.message).toMatch(/40%/);
  });

  it('marks a completed project as COMPLETE with no next action', () => {
    const result = computeProjectHealth({
      status: 'COMPLETED',
      milestones: [
        milestone({ title: 'a', orderIndex: 0, status: 'VERIFIED', progressPercent: 100 }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    expect(result.health).toBe('COMPLETE');
    expect(result.healthScore).toBe(100);
    expect(result.nextAction).toBeNull();
  });

  it('counts COMPLETE and VERIFIED as finished', () => {
    const result = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'a', orderIndex: 0, status: 'COMPLETE', progressPercent: 100 }),
        milestone({ title: 'b', orderIndex: 1, status: 'VERIFIED', progressPercent: 100 }),
        milestone({ title: 'c', orderIndex: 2, status: 'PLANNED', progressPercent: 0 }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });
    expect(result.completedMilestones).toBe(2);
    expect(result.totalMilestones).toBe(3);
  });

  it('is deterministic: identical input yields identical output', () => {
    const input = {
      status: 'IN_PROGRESS' as ProjectState,
      milestones: [
        milestone({ title: 'a', orderIndex: 0, status: 'IN_PROGRESS', progressPercent: 30 }),
        milestone({ title: 'b', orderIndex: 1, status: 'BLOCKED', progressPercent: 10 }),
      ],
      lastActivityAt: daysAgo(2),
      now: NOW,
    };
    expect(computeProjectHealth(input)).toEqual(computeProjectHealth(input));
  });

  it('ignores milestone input order and sorts by orderIndex', () => {
    const ordered = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'a', orderIndex: 0, status: 'IN_PROGRESS', progressPercent: 30 }),
        milestone({ title: 'b', orderIndex: 1, status: 'IN_PROGRESS', progressPercent: 60 }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    const shuffled = computeProjectHealth({
      status: 'IN_PROGRESS',
      milestones: [
        milestone({ title: 'b', orderIndex: 1, status: 'IN_PROGRESS', progressPercent: 60 }),
        milestone({ title: 'a', orderIndex: 0, status: 'IN_PROGRESS', progressPercent: 30 }),
      ],
      lastActivityAt: daysAgo(1),
      now: NOW,
    });

    expect(shuffled).toEqual(ordered);
  });
});