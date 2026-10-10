import { and, count, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { evidence } from '../../db/schema/trust';
import { education, experiences } from '../../db/schema/profile-content';
import { projects, projectMilestones } from '../../db/schema/projects';
import { profiles, users } from '../../db/schema/identity';
import { skills, userSkills } from '../../db/schema/skills';
import { mentorRequests } from '../../db/schema/mentorship';
import { supportCampaigns } from '../../db/schema/support';
import { potentialAssessments } from '../../db/schema/ai';
import { getLatestAssessment, loadDimensionScores } from '../potential/service';
import { unreadCount } from '../notifications/service';

/**
 * The caller's own dashboard.
 *
 * **What this deliberately is not.** There is no headline number. Not "potential", not a
 * percentile, not "you are 73% of the way to being a senior engineer". Every figure here is
 * either a count of real rows or a gap that can be closed, and each one names the records it
 * came from. A dashboard whose top line is a single number invites exactly the reading this
 * product exists to prevent: that the number means something about a person that the records
 * do not support.
 *
 * **The provenance split is the centre.** How much of a profile is verified by somebody else
 * and how much is somebody's own word is the distinction the entire verification layer exists
 * to make. A dashboard that buried it would be making the opposite argument to the one the
 * product makes everywhere else.
 *
 * **Gaps are actions, not judgements.** "You claim five skills and none are verified" is a
 * fact with a next step. "Your technical depth is below market" is an opinion, and nobody
 * should be able to add one here without it being obvious that it is one.
 *
 * Every query is scoped to `userId`. There is no cross-user read in this file, because a
 * dashboard that could show somebody else's numbers is a ranking table.
 */

export interface ProvenanceCounts {
  total: number;
  /** Claimed and nobody has checked. Somebody's own word. */
  selfReported: number;
  /** Checked by somebody other than the claimant. */
  verified: number;
  rejected: number;
}

export interface Dashboard {
  profile: {
    displayName: string;
    handle: string | null;
    headline: string | null;
    /**
     * How complete the *record* is. Named `recordCompletion` rather than `score` so it
     * cannot be read as a judgement about the person.
     */
    recordCompletion: number;
  };

  skills: ProvenanceCounts & {
    /** Claimed but unverified. What verification would actually change. */
    unverified: { id: string; name: string; context: string; level: number }[];
  };

  claims: ProvenanceCounts;
  evidence: { total: number };

  work: {
    total: number;
    verified: number;
    inProgress: number;
    completed: number;
    /** Finished work nobody has checked: the highest-value item on this dashboard. */
    milestonesAwaitingVerification: number;
  };

  /**
   * Dimensions with nothing measurable. Reported because "no data" and "measured as zero"
   * are different facts, and collapsing them is how a platform ends up implying somebody
   * lacks a capability nobody ever looked for.
   */
  potential: {
    computedAt: string;
    measuredDimensions: number;
    unmeasuredDimensions: number;
    unmeasured: string[];
  } | null;

  /** Concrete next steps, each derived from a specific record. */
  gaps: { kind: string; detail: string; actionUrl: string }[];

  /** Real events, newest first. Derived from rows, never generated. */
  activity: { kind: string; detail: string; at: string; actionUrl: string }[];

  inbox: { unread: number };
}

/**
 * One grouped query for "how much of this is somebody's word".
 *
 * A single query rather than four. This dashboard is polled, and four round trips to count
 * rows is four chances for one of them to drift from the others.
 */
/**
 * One grouped query for "how much of this is somebody's word".
 *
 * A single query rather than four. This dashboard is polled, and four round trips to count
 * rows is four chances for one of them to drift from the others.
 *
 * `ownerColumn` is a parameter rather than assumed to be `user_id`: `projects` keys on
 * `owner_id`, and assuming otherwise produced a query with an empty column in the WHERE
 * clause that failed loudly at the database rather than quietly at the type checker.
 */
async function provenanceOf(
  db: Db,
  table: PgTable,
  ownerColumn: 'userId' | 'ownerId',
  userId: string,
): Promise<ProvenanceCounts> {
  // `user_skills`, `education`, `experiences` and `projects` all carry a verification
  // status; that plus the owner column is the only thing this function reads. Expressing it
  // as a generic over their column types fights Drizzle's `TableConfig` for no benefit, so
  // the shape is asserted once, here, where it is visible, rather than smuggled through a
  // type parameter that does not typecheck.
  const scoped = table as unknown as Record<'userId' | 'ownerId' | 'verificationStatus', PgColumn>;

  const counts: ProvenanceCounts = { total: 0, selfReported: 0, verified: 0, rejected: 0 };

  const rows = (await db
    .select({ status: scoped.verificationStatus, total: count() })
    .from(table)
    .where(eq(scoped[ownerColumn], userId))
    .groupBy(scoped.verificationStatus)) as { status: string; total: number }[];

  for (const row of rows) {
    counts.total += row.total;
    if (row.status === 'REJECTED') counts.rejected += row.total;
    else if (isSelfReported(row.status)) counts.selfReported += row.total;
    else counts.verified += row.total;
  }

  return counts;
}

function addProvenance(a: ProvenanceCounts, b: ProvenanceCounts): ProvenanceCounts {
  return {
    total: a.total + b.total,
    selfReported: a.selfReported + b.selfReported,
    verified: a.verified + b.verified,
    rejected: a.rejected + b.rejected,
  };
}

/**
 * Levels at which somebody other than the claimant has examined the artefact.
 *
 * `DOCUMENT_VERIFIED` is the weakest of these, and it is still somebody looking at a
 * document rather than the person describing themselves — a different kind of claim even
 * when the document is one they uploaded. Everything not in this set and not `REJECTED` is
 * the claimant's own word.
 */
const CHECKED_LEVELS: ReadonlySet<string> = new Set([
  'DOCUMENT_VERIFIED',
  'SOURCE_VERIFIED',
  'MENTOR_VERIFIED',
  'ORGANIZATION_VERIFIED',
]);

function isSelfReported(status: string): boolean {
  return !CHECKED_LEVELS.has(status);
}

export async function buildDashboard(db: Db, userId: string): Promise<Dashboard> {
  const [profile, skillCounts, educationCounts, experienceCounts, projectCounts, work, evidenceTotal, mentorPending] =
    await Promise.all([
      db
        .select({
          displayName: users.displayName,
          handle: users.handle,
          headline: profiles.headline,
          recordCompletion: profiles.profileCompletion,
        })
        .from(users)
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(eq(users.id, userId))
        .limit(1),

      provenanceOf(db, userSkills, 'userId', userId),
      provenanceOf(db, education, 'userId', userId),
      provenanceOf(db, experiences, 'userId', userId),
      provenanceOf(db, projects, 'ownerId', userId),

      workSummary(db, userId),
      db
        .select({ total: count() })
        .from(evidence)
        .where(and(eq(evidence.userId, userId), isNull(evidence.revokedAt))),
      db
        .select({ total: count() })
        .from(mentorRequests)
        .where(and(eq(mentorRequests.menteeId, userId), eq(mentorRequests.status, 'PENDING'))),
    ]);

  const [unverifiedSkills, latestAssessment] = await Promise.all([
    db
      .select({
        id: userSkills.id,
        name: skills.name,
        context: userSkills.context,
        level: userSkills.level,
      })
      .from(userSkills)
      .innerJoin(skills, eq(userSkills.skillId, skills.id))
      .where(and(eq(userSkills.userId, userId), isNull(userSkills.verifiedAt)))
      .orderBy(desc(userSkills.level))
      .limit(8),

    getLatestAssessment(db, userId),
  ]);

  // Dimensions live in their own table, so "unmeasured" needs a second read. Reporting the
  // count of null scores is the whole point: a dimension nobody could measure must not
  // silently read as a dimension that measured zero.
  const dimensions = latestAssessment ? await loadDimensionScores(db, latestAssessment.id) : [];

  const claims = addProvenance(addProvenance(educationCounts, experienceCounts), projectCounts);
  const evidenceCount = evidenceTotal[0]?.total ?? 0;
  const pendingMentors = mentorPending[0]?.total ?? 0;

  return {
    profile: {
      displayName: profile[0]?.displayName ?? 'Unknown',
      handle: profile[0]?.handle ?? null,
      headline: profile[0]?.headline ?? null,
      recordCompletion: profile[0]?.recordCompletion ?? 0,
    },
    skills: { ...skillCounts, unverified: unverifiedSkills },
    claims,
    evidence: { total: evidenceCount },
    work,
    potential: latestAssessment
      ? {
          computedAt: latestAssessment.computedAt.toISOString(),
          measuredDimensions: dimensions.filter((d) => d.score !== null).length,
          unmeasuredDimensions: dimensions.filter((d) => d.score === null).length,
          unmeasured: dimensions.filter((d) => d.score === null).map((d) => d.dimension),
        }
      : null,
    gaps: buildGaps({
      skills: skillCounts,
      evidenceTotal: evidenceCount,
      mentorPending: pendingMentors,
      work,
      assessmentComputed: Boolean(latestAssessment),
    }),
    activity: await recentActivity(db, userId),
    inbox: { unread: await unreadCount(db, userId) },
  };
}

async function workSummary(db: Db, userId: string): Promise<Dashboard['work']> {
  const [projectRows, milestoneRows] = await Promise.all([
    db
      .select({ status: projects.status, verificationStatus: projects.verificationStatus })
      .from(projects)
      .where(eq(projects.ownerId, userId)),
    db
      .select({ status: projectMilestones.status })
      .from(projectMilestones)
      .innerJoin(projects, eq(projectMilestones.projectId, projects.id))
      .where(eq(projects.ownerId, userId)),
  ]);

  return {
    total: projectRows.length,
    // A project verified is one somebody else examined. The same distinction as everywhere.
    verified: projectRows.filter((row) => !isSelfReported(row.verificationStatus)).length,
    inProgress: projectRows.filter((row) => row.status === 'IN_PROGRESS').length,
    completed: projectRows.filter((row) => row.status === 'COMPLETED').length,
    milestonesAwaitingVerification: milestoneRows.filter((row) => row.status === 'COMPLETE').length,
  };
}

interface GapInput {
  skills: ProvenanceCounts;
  evidenceTotal: number;
  mentorPending: number;
  work: Dashboard['work'];
  assessmentComputed: boolean;
}

/**
 * Next steps, ordered by how much the record is worth rather than by how easy it is.
 *
 * A finished milestone nobody has checked beats an empty profile section: the work already
 * happened, and it is the one gap a user is most likely not to notice.
 */
function buildGaps(input: GapInput): Dashboard['gaps'] {
  const gaps: Dashboard['gaps'] = [];

  if (input.work.milestonesAwaitingVerification > 0) {
    gaps.push({
      kind: 'VERIFY_WORK',
      detail:
        `${input.work.milestonesAwaitingVerification} milestone(s) are finished but nobody has ` +
        `checked the work behind them. Self-declared completion verifies nothing.`,
      actionUrl: '/projects',
    });
  }

  if (input.skills.total > 0 && input.evidenceTotal === 0) {
    gaps.push({
      kind: 'ATTACH_EVIDENCE',
      detail:
        'You have claimed skills but attached no evidence to any of them. A claim is your own ' +
        'word until somebody else examines a document behind it.',
      actionUrl: '/verification/evidence',
    });
  }

  if (input.skills.selfReported > 0) {
    gaps.push({
      kind: 'TRUST_IS_SELF_REPORTED',
      detail:
        `All ${input.skills.selfReported} of your ${input.skills.total} skill claim(s) are ` +
        `self-reported. Verified skills carry more weight in matching, and the difference is ` +
        `visible to anybody reading your profile.`,
      actionUrl: '/skills',
    });
  }

  if (input.mentorPending > 0) {
    gaps.push({
      kind: 'MENTOR_REQUEST_PENDING',
      detail: `${input.mentorPending} mentorship request(s) have not been answered.`,
      actionUrl: '/mentors/requests',
    });
  }

  if (!input.assessmentComputed) {
    gaps.push({
      kind: 'COMPUTE_POTENTIAL',
      detail:
        'The human potential engine has not been run for your profile, so none of its ' +
        'dimensions have been measured. A dimension with no data reports as unmeasured, ' +
        'never as zero.',
      actionUrl: '/potential',
    });
  }

  return gaps;
}

/**
 * Recent real events.
 *
 * Every row here is a record that exists, not a sentence produced about one. The AI layer
 * does not appear in this list at all: an activity feed of generated summaries would be the
 * one place on the dashboard where something is shown without a row behind it.
 */
async function recentActivity(db: Db, userId: string): Promise<Dashboard['activity']> {
  const [evidenceRows, projectRows, supportRows, assessmentRows] = await Promise.all([
    db
      .select({
        title: evidence.title,
        createdAt: evidence.createdAt,
        verificationStatus: evidence.verificationStatus,
      })
      .from(evidence)
      .where(and(eq(evidence.userId, userId), isNull(evidence.revokedAt)))
      .orderBy(desc(evidence.createdAt))
      .limit(5),
    db
      .select({ id: projects.id, title: projects.title, updatedAt: projects.updatedAt })
      .from(projects)
      .where(eq(projects.ownerId, userId))
      .orderBy(desc(projects.updatedAt))
      .limit(5),
    db
      .select({
        id: supportCampaigns.id,
        title: supportCampaigns.title,
        createdAt: supportCampaigns.createdAt,
      })
      .from(supportCampaigns)
      .where(eq(supportCampaigns.ownerId, userId))
      .orderBy(desc(supportCampaigns.createdAt))
      .limit(5),
    db
      .select({ createdAt: potentialAssessments.createdAt })
      .from(potentialAssessments)
      .where(eq(potentialAssessments.userId, userId))
      .orderBy(desc(potentialAssessments.createdAt))
      .limit(1),
  ]);

  const activity = [
    ...evidenceRows.map((row) => ({
      kind: 'EVIDENCE_ADDED',
      detail: `Evidence "${row.title}" is ${row.verificationStatus.replace(/_/g, ' ').toLowerCase()}`,
      at: row.createdAt.toISOString(),
      actionUrl: '/verification/evidence',
    })),
    ...projectRows.map((row) => ({
      kind: 'PROJECT_UPDATED',
      detail: `Project "${row.title}"`,
      at: row.updatedAt.toISOString(),
      actionUrl: `/projects/${row.id}`,
    })),
    ...supportRows.map((row) => ({
      kind: 'SUPPORT_CAMPAIGN',
      detail: `Support campaign "${row.title}"`,
      at: row.createdAt.toISOString(),
      actionUrl: `/support/campaigns/${row.id}`,
    })),
    ...assessmentRows.map((row) => ({
      kind: 'POTENTIAL_COMPUTED',
      detail: 'Potential dimensions were recomputed from your records',
      at: row.createdAt.toISOString(),
      actionUrl: '/potential',
    })),
  ];

  return activity.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10);
}