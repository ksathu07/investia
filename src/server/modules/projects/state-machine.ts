/**
 * Milestone and project state machines.
 *
 * Pure functions with explicit adjacency maps. Two reasons this is not a `switch`
 * inside a service:
 *
 *  1. **Testability.** Every legal and illegal transition can be asserted without a
 *     database, and illegal transitions are a correctness property, not a runtime
 *     accident.
 *  2. **Database agreement.** The check constraint on `project_milestones` requires
 *     `COMPLETE`/`VERIFIED` to have a `completed_at`. This map is the application
 *     half of the same invariant; the constraint is the enforcement half. If they
 *     ever disagree, the database wins and the request fails loudly.
 */

export const MILESTONE_STATES = [
  'PLANNED',
  'IN_PROGRESS',
  'BLOCKED',
  'COMPLETE',
  'VERIFIED',
] as const;

export type MilestoneState = (typeof MILESTONE_STATES)[number];

/**
 * Legal transitions.
 *
 * Notable rules:
 *  - `VERIFIED` → anything is permitted only via revocation, which is modelled as a
 *    separate administrative action rather than a forward transition. Keeping
 *    verification terminal here prevents silent un-verification through the normal
 *    update path.
 *  - `COMPLETE` → `IN_PROGRESS` is allowed because a milestone discovered to be
 *    incomplete must be reopened. Blocking that would force a data lie.
 */
export const MILESTONE_TRANSITIONS: Record<MilestoneState, readonly MilestoneState[]> = {
  PLANNED: ['IN_PROGRESS', 'BLOCKED'],
  IN_PROGRESS: ['COMPLETE', 'BLOCKED', 'PLANNED'],
  BLOCKED: ['IN_PROGRESS', 'PLANNED'],
  COMPLETE: ['VERIFIED', 'IN_PROGRESS'],
  VERIFIED: [],
};

export interface TransitionResult {
  allowed: boolean;
  reason?: string;
}

export function canTransitionMilestone(from: MilestoneState, to: MilestoneState): boolean {
  if (from === to) return true;
  return MILESTONE_TRANSITIONS[from].includes(to);
}

export function assertMilestoneTransition(from: MilestoneState, to: MilestoneState): TransitionResult {
  if (canTransitionMilestone(from, to)) return { allowed: true };
  return {
    allowed: false,
    reason:
      from === 'VERIFIED'
        ? 'A verified milestone cannot be moved back. Revoke the verification instead.'
        : `Cannot move a milestone from ${from} to ${to}.`,
  };
}

/**
 * Progress constraints implied by state.
 *
 * A `PLANNED` milestone claiming 90% progress is internally inconsistent and would
 * make project progress meaningless, so the range is enforced per state rather than
 * only as a global 0–100 check.
 */
export const MILESTONE_PROGRESS_RANGES: Record<MilestoneState, readonly [number, number]> = {
  PLANNED: [0, 0],
  IN_PROGRESS: [1, 99],
  BLOCKED: [1, 99],
  COMPLETE: [100, 100],
  VERIFIED: [100, 100],
};

export function isProgressConsistent(state: MilestoneState, progressPercent: number): boolean {
  const [min, max] = MILESTONE_PROGRESS_RANGES[state];
  return progressPercent >= min && progressPercent <= max;
}

/** Timestamps a state implies. Returns only the fields that must be set or cleared. */
export function milestoneTimestamps(
  from: MilestoneState,
  to: MilestoneState,
  now: Date,
): { startedAt?: Date | null; completedAt?: Date | null } {
  const result: { startedAt?: Date | null; completedAt?: Date | null } = {};

  if (to === 'IN_PROGRESS' && from === 'PLANNED') result.startedAt = now;
  // Reopening must clear the completion timestamp, or the row would contradict itself.
  if (to === 'IN_PROGRESS' && from === 'COMPLETE') result.completedAt = null;

  if (to === 'COMPLETE') {
    result.completedAt = now;
    if (from === 'PLANNED') result.startedAt = now;
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* Project status                                                              */
/* -------------------------------------------------------------------------- */

export const PROJECT_STATES = [
  'IDEA',
  'PLANNING',
  'IN_PROGRESS',
  'PAUSED',
  'COMPLETED',
  'ABANDONED',
] as const;

export type ProjectState = (typeof PROJECT_STATES)[number];

export const PROJECT_TRANSITIONS: Record<ProjectState, readonly ProjectState[]> = {
  IDEA: ['PLANNING', 'IN_PROGRESS', 'ABANDONED'],
  PLANNING: ['IN_PROGRESS', 'PAUSED', 'ABANDONED'],
  // `COMPLETED` requires every milestone to be COMPLETE or VERIFIED — checked in
  // the service, because it is a data condition rather than a transition rule.
  IN_PROGRESS: ['PAUSED', 'COMPLETED', 'ABANDONED'],
  PAUSED: ['IN_PROGRESS', 'PLANNING', 'ABANDONED'],
  COMPLETED: [],
  ABANDONED: [],
};

export function canTransitionProject(from: ProjectState, to: ProjectState): boolean {
  if (from === to) return true;
  return PROJECT_TRANSITIONS[from].includes(to);
}

/**
 * A project may only be marked COMPLETED when nothing is still in flight.
 * Reopening a completed project is intentionally not a transition: a finished
 * project that starts moving again is a different project, and recording it as the
 * same one would corrupt the growth timeline.
 */
export function completionBlockers(incompleteMilestoneCount: number): string[] {
  if (incompleteMilestoneCount > 0) {
    return [
      `${incompleteMilestoneCount} milestone(s) are not complete. ` +
        'Finish or explicitly abandon them before completing the project.',
    ];
  }
  return [];
}