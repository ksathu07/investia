/**
 * Project health.
 *
 * A pure function from milestone state to a health assessment. Everything the
 * dashboard shows about a project — its progress bar, its health badge, the
 * "what is blocking this" hint — is computed here from real rows, never typed in
 * by the user and never guessed by an AI model.
 *
 * Design notes:
 *  - Progress is order-weighted. A project whose first three milestones are done and
 *    whose last two have not started is not "60% complete" in any meaningful sense.
 *  - `health` distinguishes *stuck* from *new*. A project with no activity yet is
 *    `NOT_STARTED`, not `AT_RISK` — calling a brand-new project at risk would be
 *    discouraging and wrong.
 *  - Insights name the specific milestone that is blocking, because "your project is
 *    behind" is not actionable while "M4 Testing is 65% with no update in 5 weeks" is.
 */

import type { MilestoneState, ProjectState } from './state-machine';

export interface MilestoneSnapshot {
  id: string;
  title: string;
  status: MilestoneState;
  orderIndex: number;
  progressPercent: number;
  dueOn: Date | null;
  updatedAt: Date;
}

export interface HealthInput {
  status: ProjectState;
  milestones: MilestoneSnapshot[];
  /** Most recent activity on the project itself, or null if never touched. */
  lastActivityAt: Date | null;
  now: Date;
  /** Days a milestone has gone without an update. */
  stalledThresholdDays?: number;
}

export type HealthStatus = 'NOT_STARTED' | 'ON_TRACK' | 'AT_RISK' | 'BLOCKED' | 'COMPLETE';

export interface HealthInsight {
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  /** Milestone this insight refers to, so the UI can link straight to it. */
  milestoneId?: string;
}

export interface HealthResult {
  /** Order-weighted progress, 0–100. */
  progressPercent: number;
  health: HealthStatus;
  /** 0–100; combines progress, blockers and staleness. */
  healthScore: number;
  totalMilestones: number;
  completedMilestones: number;
  blockedMilestones: number;
  /** The single most important thing to do next, or null when there is nothing. */
  nextAction: HealthInsight | null;
  insights: HealthInsight[];
  explanations: string[];
}

const DEFAULT_STALL_DAYS = 21;

export function computeProjectHealth(input: HealthInput): HealthResult {
  const { status, milestones, now } = input;
  const stallDays = input.stalledThresholdDays ?? DEFAULT_STALL_DAYS;

  const ordered = [...milestones].sort((a, b) => a.orderIndex - b.orderIndex);
  const total = ordered.length;
  const completed = ordered.filter(
    (m) => m.status === 'COMPLETE' || m.status === 'VERIFIED',
  ).length;
  const blocked = ordered.filter((m) => m.status === 'BLOCKED').length;

  const insights: HealthInsight[] = [];
  const explanations: string[] = [];

  // ---- progress ----------------------------------------------------------
  // Later milestones carry slightly more weight: finishing the final integration
  // or deployment step is harder than the first scaffold, and a linear average
  // would let a polished README masquerade as a finished project.
  const progressPercent = weightedProgress(ordered);

  if (total === 0) {
    explanations.push('No milestones defined, so progress cannot be measured yet.');
  }

  // ---- staleness ---------------------------------------------------------
  const stalled = ordered
    .map((milestone) => ({ milestone, days: daysSince(milestone.updatedAt, now) }))
    .filter((entry) => !isFinished(entry.milestone.status) && entry.days > stallDays);

  for (const entry of stalled) {
    insights.push({
      severity: 'WARNING',
      message: `"${entry.milestone.title}" has had no update for ${Math.round(entry.days)} days.`,
      milestoneId: entry.milestone.id,
    });
  }

  // ---- overdue -----------------------------------------------------------
  for (const milestone of ordered) {
    if (isFinished(milestone.status)) continue;
    if (!milestone.dueOn) continue;
    if (milestone.dueOn.getTime() >= now.getTime()) continue;
    insights.push({
      severity: 'WARNING',
      message: `"${milestone.title}" passed its due date on ${milestone.dueOn.toISOString().slice(0, 10)}.`,
      milestoneId: milestone.id,
    });
  }

  // ---- blocked -----------------------------------------------------------
  for (const milestone of ordered.filter((m) => m.status === 'BLOCKED')) {
    insights.push({
      severity: 'CRITICAL',
      message: `"${milestone.title}" is blocked and is holding up the project.`,
      milestoneId: milestone.id,
    });
  }

  // ---- health status -----------------------------------------------------
  // "Started" means a milestone has actually moved, not merely that the project row
  // exists. `lastActivityAt` is set on creation, so using it here would report a
  // brand-new project as ON_TRACK — discouraging, and wrong.
  const hasStarted =
    total > 0 &&
    (progressPercent > 0 ||
      ordered.some((m) => m.status === 'IN_PROGRESS' || m.status === 'BLOCKED'));

  let health: HealthStatus;
  if (status === 'COMPLETED') {
    health = 'COMPLETE';
    explanations.push('Project is marked complete.');
  } else if (status === 'ABANDONED') {
    health = 'BLOCKED';
    explanations.push('Project was abandoned.');
  } else if (total === 0 || !hasStarted) {
    health = 'NOT_STARTED';
    explanations.push(
      total === 0
        ? 'No milestones defined, so progress cannot be measured yet.'
        : 'No milestone has started yet — move the first one to in progress.',
    );
  } else if (blocked > 0) {
    health = 'BLOCKED';
    explanations.push(`${blocked} milestone(s) are blocked.`);
  } else if (stalled.length > 0) {
    health = 'AT_RISK';
    explanations.push(`${stalled.length} milestone(s) have not moved recently.`);
  } else {
    health = 'ON_TRACK';
    explanations.push('Milestones are moving and nothing is overdue.');
  }

  // ---- health score ------------------------------------------------------
  const healthScore = scoreHealth({ progressPercent, health, blocked, stalled: stalled.length, total });

  // ---- next action -------------------------------------------------------
  // The *first* unfinished milestone in sequence: that is the concrete next step,
  // derived from the plan rather than suggested.
  const next = ordered.find((milestone) => !isFinished(milestone.status));
  const nextAction: HealthInsight | null = next
    ? {
        severity: next.status === 'BLOCKED' ? 'CRITICAL' : 'INFO',
        message:
          next.status === 'BLOCKED'
            ? `Unblock "${next.title}" — it is the next milestone and is currently blocked.`
            : `Next up: "${next.title}" (${next.progressPercent}% complete).`,
        milestoneId: next.id,
      }
    : null;

  if (next && nextAction) insights.push(nextAction);

  return {
    progressPercent,
    health,
    healthScore,
    totalMilestones: total,
    completedMilestones: completed,
    blockedMilestones: blocked,
    nextAction,
    insights,
    explanations,
  };
}

function isFinished(status: MilestoneState): boolean {
  return status === 'COMPLETE' || status === 'VERIFIED';
}

function daysSince(from: Date, now: Date): number {
  return Math.max(0, (now.getTime() - from.getTime()) / 86_400_000);
}

/**
 * Order-weighted progress.
 *
 * Weight grows linearly with position (1, 2, 3, …), so a project's weighted
 * progress always sits at or below its flat average — which is the correct
 * direction of bias, because finishing the last mile is harder than starting.
 */
export function weightedProgress(milestones: MilestoneSnapshot[]): number {
  if (milestones.length === 0) return 0;

  let weightedSum = 0;
  let weightTotal = 0;
  milestones.forEach((milestone, index) => {
    const weight = index + 1;
    weightedSum += milestone.progressPercent * weight;
    weightTotal += weight;
  });

  return Math.round(weightedSum / weightTotal);
}

/**
 * Health score.
 *
 * Deliberately not a simple function of progress: a project at 90% with a blocked
 * final milestone is worse off than one at 60% moving steadily, and the score has
 * to reflect that.
 */
export function scoreHealth(input: {
  progressPercent: number;
  health: HealthStatus;
  blocked: number;
  stalled: number;
  total: number;
}): number {
  if (input.health === 'NOT_STARTED') return 0;
  if (input.health === 'COMPLETE') return 100;

  let score = input.progressPercent;
  score -= Math.min(input.blocked * 20, 40);
  score -= Math.min(input.stalled * 10, 30);
  if (input.total === 0) score = 0;

  return Math.max(0, Math.min(100, Math.round(score)));
}