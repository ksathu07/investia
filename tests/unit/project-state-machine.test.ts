import { describe, expect, it } from 'vitest';
import {
  assertMilestoneTransition,
  canTransitionMilestone,
  canTransitionProject,
  completionBlockers,
  isProgressConsistent,
  MILESTONE_PROGRESS_RANGES,
  MILESTONE_STATES,
  MILESTONE_TRANSITIONS,
  milestoneTimestamps,
  PROJECT_TRANSITIONS,
} from '@/server/modules/projects/state-machine';

/**
 * Milestone and project state machines.
 *
 * These are the tests the brief asks for explicitly ("milestone state
 * transitions"). They are pure-function tests with no database, because the state
 * machine is a correctness property in its own right — if it is wrong, the database
 * constraint and the service are both wrong in the same direction.
 */

describe('milestone state machine', () => {
  it('permits the normal forward path', () => {
    expect(canTransitionMilestone('PLANNED', 'IN_PROGRESS')).toBe(true);
    expect(canTransitionMilestone('IN_PROGRESS', 'COMPLETE')).toBe(true);
    expect(canTransitionMilestone('COMPLETE', 'VERIFIED')).toBe(true);
  });

  it('permits a no-op transition', () => {
    for (const state of MILESTONE_STATES) {
      expect(canTransitionMilestone(state, state)).toBe(true);
    }
  });

  it('refuses to skip straight to complete from planned', () => {
    // Going straight from PLANNED to COMPLETE would fabricate finished work.
    expect(canTransitionMilestone('PLANNED', 'COMPLETE')).toBe(false);
    expect(canTransitionMilestone('PLANNED', 'VERIFIED')).toBe(false);
  });

  it('refuses to verify something that was never completed', () => {
    expect(canTransitionMilestone('IN_PROGRESS', 'VERIFIED')).toBe(false);
    expect(canTransitionMilestone('BLOCKED', 'VERIFIED')).toBe(false);
    expect(canTransitionMilestone('PLANNED', 'VERIFIED')).toBe(false);
  });

  it('treats verification as terminal', () => {
    expect(MILESTONE_TRANSITIONS.VERIFIED).toEqual([]);
    expect(canTransitionMilestone('VERIFIED', 'IN_PROGRESS')).toBe(false);
    expect(canTransitionMilestone('VERIFIED', 'COMPLETE')).toBe(false);

    const result = assertMilestoneTransition('VERIFIED', 'IN_PROGRESS');
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/revoke/i);
  });

  it('allows reopening a completed milestone, and clears its timestamp', () => {
    // A milestone discovered to be incomplete must be reopened; blocking this would
    // force the user to leave a false record in place.
    expect(canTransitionMilestone('COMPLETE', 'IN_PROGRESS')).toBe(true);

    const timestamps = milestoneTimestamps('COMPLETE', 'IN_PROGRESS', new Date());
    expect(timestamps.completedAt).toBeNull();
  });

  it('sets completedAt when completing, and startedAt when first starting', () => {
    const now = new Date('2026-03-01T12:00:00Z');

    const completing = milestoneTimestamps('IN_PROGRESS', 'COMPLETE', now);
    expect(completing.completedAt).toEqual(now);

    const starting = milestoneTimestamps('PLANNED', 'IN_PROGRESS', now);
    expect(starting.startedAt).toEqual(now);
    expect(starting.completedAt).toBeUndefined();

    const direct = milestoneTimestamps('PLANNED', 'COMPLETE', now);
    // Reachable only if the state check is bypassed; timestamps stay consistent anyway.
    expect(direct.startedAt).toEqual(now);
  });

  it('explains why a transition was refused', () => {
    const result = assertMilestoneTransition('PLANNED', 'VERIFIED');
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('Cannot move a milestone from PLANNED to VERIFIED.');
  });

  it('rejects progress that contradicts the target state', () => {
    expect(isProgressConsistent('PLANNED', 0)).toBe(true);
    expect(isProgressConsistent('PLANNED', 50)).toBe(false);
    expect(isProgressConsistent('IN_PROGRESS', 50)).toBe(true);
    expect(isProgressConsistent('IN_PROGRESS', 100)).toBe(false);
    expect(isProgressConsistent('COMPLETE', 100)).toBe(true);
    expect(isProgressConsistent('COMPLETE', 99)).toBe(false);
    expect(isProgressConsistent('VERIFIED', 100)).toBe(true);
  });

  it('keeps every state covered by a progress range', () => {
    for (const state of MILESTONE_STATES) {
      expect(MILESTONE_PROGRESS_RANGES[state]).toBeDefined();
      const [min, max] = MILESTONE_PROGRESS_RANGES[state];
      expect(min).toBeLessThanOrEqual(max);
      expect(isProgressConsistent(state, min)).toBe(true);
      expect(isProgressConsistent(state, max)).toBe(true);
    }
  });
});

describe('project state machine', () => {
  it('permits the forward path', () => {
    expect(canTransitionProject('IDEA', 'PLANNING')).toBe(true);
    expect(canTransitionProject('PLANNING', 'IN_PROGRESS')).toBe(true);
    expect(canTransitionProject('IN_PROGRESS', 'COMPLETED')).toBe(true);
  });

  it('refuses to complete a project that was never started', () => {
    expect(canTransitionProject('IDEA', 'COMPLETED')).toBe(false);
    expect(canTransitionProject('PLANNING', 'COMPLETED')).toBe(false);
  });

  it('treats COMPLETED and ABANDONED as terminal', () => {
    expect(PROJECT_TRANSITIONS.COMPLETED).toEqual([]);
    expect(PROJECT_TRANSITIONS.ABANDONED).toEqual([]);
    expect(canTransitionProject('COMPLETED', 'IN_PROGRESS')).toBe(false);
    expect(canTransitionProject('ABANDONED', 'IN_PROGRESS')).toBe(false);
  });

  it('allows abandoning from any active state', () => {
    for (const state of ['IDEA', 'PLANNING', 'IN_PROGRESS', 'PAUSED'] as const) {
      expect(canTransitionProject(state, 'ABANDONED')).toBe(true);
    }
  });

  it('reports why completion is blocked', () => {
    expect(completionBlockers(0)).toEqual([]);
    expect(completionBlockers(2)).toHaveLength(1);
    expect(completionBlockers(1)[0]).toMatch(/1 milestone/);
  });
});