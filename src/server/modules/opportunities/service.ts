import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  opportunityMatches,
  opportunities,
  type OpportunityRow,
} from '../../db/schema/opportunities';
import { profiles } from '../../db/schema/identity';
import { skills, userSkills } from '../../db/schema/skills';
import { evidence } from '../../db/schema/trust';
import { AppError } from '../../lib/errors';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import { NOTIFICATION_KEYS } from '../notifications/keys';
import { notifyQuietly } from '../notifications/service';
import { trustRank } from '../verification/status';
import {
  rankOpportunities,
  type CandidateProfile,
  type OpportunityMatch,
  type OpportunityRequirement,
  type VerificationLevel,
} from './matching';

/**
 * Opportunities.
 *
 * The service is thin on purpose: posting an opportunity is ordinary CRUD, and everything
 * that makes this module worth reading is in `matching.ts`, which is pure and tested
 * without a database. What remains here is loading — and loading is where the interesting
 * authorisation decision lives.
 *
 * **Match visibility is the caller's own.** `opportunity_matches` is a recommendation
 * cache: it says "this posting overlaps what you claimed", and that statement is only
 * meaningful relative to one person's profile. There is no route that lists how a given
 * opportunity ranked for other people, because a rank is an opinion about a person and
 * opinions about people do not belong in a shared table's API.
 */

const OPEN_STATUSES = ['OPEN'] as const;

export interface CreateOpportunityInput {
  title: string;
  opportunityType: string;
  description: string;
  summary?: string | null;
  responsibilities?: string | null;
  location?: string | null;
  isRemote?: boolean;
  requiredSkillSlugs?: string[];
  preferredSkillSlugs?: string[];
  /** A stated requirement, never a ranking input. */
  minVerificationLevel?: VerificationLevel;
  applicationUrl?: string | null;
  applicationDeadline?: string | null;
  startsOn?: string | null;
  endsOn?: string | null;
  openingsCount?: number;
  organizationId?: string | null;
}

export async function createOpportunity(
  db: Db,
  postedBy: string,
  input: CreateOpportunityInput,
  meta: { requestId?: string | undefined } = {},
): Promise<OpportunityRow> {
  await assertKnownSkills(db, [
    ...(input.requiredSkillSlugs ?? []),
    ...(input.preferredSkillSlugs ?? []),
  ]);

  if (input.startsOn && input.endsOn && new Date(input.endsOn) < new Date(input.startsOn)) {
    throw AppError.validation('An opportunity cannot end before it starts');
  }

  const [row] = await db
    .insert(opportunities)
    .values({
      postedBy,
      organizationId: input.organizationId ?? null,
      title: input.title,
      opportunityType: input.opportunityType as OpportunityRow['opportunityType'],
      // DRAFT, never OPEN. Publishing is a separate, reviewable act.
      status: 'DRAFT',
      summary: input.summary ?? null,
      description: input.description,
      responsibilities: input.responsibilities ?? null,
      location: input.location ?? null,
      isRemote: input.isRemote ?? false,
      requiredSkillSlugs: input.requiredSkillSlugs ?? [],
      preferredSkillSlugs: input.preferredSkillSlugs ?? [],
      minVerificationLevel: input.minVerificationLevel ?? 'UNVERIFIED',
      applicationUrl: input.applicationUrl ?? null,
      applicationDeadline: input.applicationDeadline ? new Date(input.applicationDeadline) : null,
      startsOn: input.startsOn ? new Date(input.startsOn) : null,
      endsOn: input.endsOn ? new Date(input.endsOn) : null,
      openingsCount: input.openingsCount ?? 1,
    })
    .returning();

  if (!row) throw AppError.internal('Failed to create opportunity');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.OPPUNITY_CREATED,
    actorId: postedBy,
    requestId: meta.requestId,
    targetType: 'OPPORTUNITY',
    targetId: row.id,
  });

  return row;
}

/**
 * Unknown skill slugs are a refusal, not a silent drop.
 *
 * A typo in a required skill would otherwise make an opportunity match nobody, and the
 * person posting it would have no way to tell why.
 */
async function assertKnownSkills(db: Db, slugs: readonly string[]): Promise<void> {
  if (slugs.length === 0) return;
  const rows = await db.select({ slug: skills.slug }).from(skills).where(inArray(skills.slug, [...slugs]));
  const known = new Set(rows.map((row) => row.slug));
  const unknown = slugs.filter((slug) => !known.has(slug));
  if (unknown.length > 0) {
    throw AppError.validation(`Unknown skill(s): ${unknown.join(', ')}`);
  }
}

export async function publishOpportunity(
  db: Db,
  actorUserId: string,
  opportunityId: string,
): Promise<OpportunityRow> {
  const opportunity = await getOpportunity(db, opportunityId);
  assertMayManage(opportunity, actorUserId);

  if (opportunity.requiredSkillSlugs.length === 0 && !opportunity.isRemote) {
    // A posting nobody can match, for reasons the poster can fix.
    throw AppError.unprocessable(
      'Add at least one required skill, or mark the opportunity as remote, before publishing',
    );
  }

  const [row] = await db
    .update(opportunities)
    .set({ status: 'OPEN', updatedAt: new Date() })
    .where(eq(opportunities.id, opportunityId))
    .returning();

  if (!row) throw AppError.internal('Failed to publish opportunity');

  await notifyMatchesForOpportunity(db, row, opportunity);

  return row;
}

/**
 * The minimum a match must score before anybody is told about it, on the matcher's 0-100 scale.
 *
 * Without a floor, publishing one broad posting would interrupt every user on the platform,
 * and a notification for a thin overlap is worse than none: people learn to dismiss them,
 * and then dismiss the real one.
 *
 * 25 is chosen against how `scoreOpportunity` actually adds up — 14 per matched required
 * skill capped at 40, 18 per verified match capped at 35 — so it sits above a single
 * unverified skill and below two. Anything below that is overlap the user can find by
 * browsing, and anything above it needs somebody with more than one skill claimed to clear.
 */
const MATCH_NOTIFY_THRESHOLD = 25;

/**
 * Tell people a newly published opportunity matches them.
 *
 * Runs over the people who actually claim something, so it is proportional to the size of the
 * user base rather than to the size of a fan-out table. Every notification carries the match
 * score and its reasons, because a recommendation whose strength is hidden is how a platform
 * ends up telling somebody they are a fit for something they are not.
 *
 * `OPPORTUNITY_MATCH_FOUND` is email-off by default, so this stays a quiet in-app nudge
 * unless somebody asks for more.
 */
async function notifyMatchesForOpportunity(
  db: Db,
  published: OpportunityRow,
  draft: OpportunityRow,
): Promise<void> {
  const requirement: OpportunityRequirement = {
    id: published.id,
    title: published.title,
    requiredSkillSlugs: published.requiredSkillSlugs,
    preferredSkillSlugs: published.preferredSkillSlugs,
    minVerificationLevel: published.minVerificationLevel,
    isRemote: published.isRemote,
    locations: published.location ? [published.location] : [],
    deadline: published.applicationDeadline,
    openingsCount: published.openingsCount,
    organizationId: published.organizationId,
    verificationStatus: published.verificationStatus,
  };

  // A remote posting with no required skills matches on location and nothing else, so
  // there is no cheap way to narrow the audience and the honest thing is to skip the
  // fan-out rather than notify every user on the platform.
  const relevant = [...new Set(requirement.requiredSkillSlugs)];
  if (relevant.length === 0) return;

  // Only people claiming one of those skills can match. Ranking every profile on the
  // platform to tell them they match nothing would be correct and needlessly expensive.
  const candidates = await db
    .selectDistinct({ userId: userSkills.userId })
    .from(userSkills)
    .innerJoin(skills, eq(userSkills.skillId, skills.id))
    .where(inArray(skills.slug, relevant));

  for (const candidate of candidates) {
    if (candidate.userId === draft.postedBy) continue;

    const profile = await loadCandidateProfile(db, candidate.userId);
    const [match] = rankOpportunities(profile, [requirement]);
    if (!match || match.score < MATCH_NOTIFY_THRESHOLD) continue;

    await notifyQuietly(db, {
      userId: candidate.userId,
      key: NOTIFICATION_KEYS.OPPORTUNITY_MATCH_FOUND,
      title: 'An opportunity matches your profile',
      // The reasons travel with the notification. "Matches your profile" with nothing behind
      // it is an assertion; "matches on 3 verified skills you claim, 60%" is inspectable.
      // The score is stated as a number and never as a probability, and the reasons come
      // with it. "Matches your profile at 75/100 because you claim 3 of 4 required skills
      // and two are verified" is inspectable; a percentage success figure would be a lie.
      body: `"${published.title}" matches your profile (${match.score}/100, ${match.confidence.toLowerCase()} confidence). ${match.reasons.map((r) => r.detail).join(' ')}`,
      actionUrl: `/opportunities/${published.id}`,
      subjectType: 'OPPORTUNITY',
      subjectId: published.id,
      // One per opportunity per person, forever: a re-publish or a re-run of this fan-out
      // must not become a second notification about the same posting.
      dedupeKey: `opportunity.match:${published.id}`,
      payload: { score: match.score, confidence: match.confidence },
    });
  }
}



export async function closeOpportunity(
  db: Db,
  actorUserId: string,
  opportunityId: string,
): Promise<OpportunityRow> {
  const opportunity = await getOpportunity(db, opportunityId);
  assertMayManage(opportunity, actorUserId);
  const [row] = await db
    .update(opportunities)
    .set({ status: 'CLOSED', updatedAt: new Date() })
    .where(eq(opportunities.id, opportunityId))
    .returning();
  if (!row) throw AppError.internal('Failed to close opportunity');
  return row;
}

export async function getOpportunity(db: Db, id: string): Promise<OpportunityRow> {
  const [row] = await db.select().from(opportunities).where(eq(opportunities.id, id)).limit(1);
  if (!row) throw AppError.notFound('Opportunity');
  return row;
}

/** Open postings only. `DRAFT` is the poster's business alone. */
export async function listOpenOpportunities(db: Db, limit = 50) {
  return db
    .select()
    .from(opportunities)
    .where(
      and(
        inArray(opportunities.status, [...OPEN_STATUSES]),
        sql`(${opportunities.applicationDeadline} is null or ${opportunities.applicationDeadline} > now())`,
      ),
    )
    .orderBy(desc(opportunities.isFeatured), desc(opportunities.createdAt))
    .limit(limit);
}

export async function listOpportunitiesPostedBy(db: Db, postedBy: string) {
  return db
    .select()
    .from(opportunities)
    .where(eq(opportunities.postedBy, postedBy))
    .orderBy(desc(opportunities.createdAt));
}

function assertMayManage(opportunity: OpportunityRow, actorUserId: string): void {
  if (opportunity.postedBy !== actorUserId) {
    // Not `notFound`: somebody who posted it knows it exists.
    throw AppError.forbidden('You did not post this opportunity');
  }
}

/* -------------------------------------------------------------------------- */
/* Matching for one person                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Build a candidate profile from real rows.
 *
 * `evidenceRefsBySkill` is the part that matters: it is how a recommendation can point at
 * the specific artefacts behind a claim instead of asserting that a skill exists.
 */
export async function loadCandidateProfile(db: Db, userId: string): Promise<CandidateProfile> {
  const [skillRows, profile, evidenceRows] = await Promise.all([
    db
      .select({
        slug: skills.slug,
        verificationStatus: userSkills.verificationStatus,
        claimId: userSkills.id,
      })
      .from(userSkills)
      .innerJoin(skills, eq(userSkills.skillId, skills.id))
      .where(eq(userSkills.userId, userId)),

    db
      .select({ region: profiles.location })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1),

    db
      .select({
        id: evidence.id,
        subjectType: evidence.subjectType,
        subjectId: evidence.subjectId,
        verificationStatus: evidence.verificationStatus,
      })
      .from(evidence)
      .where(and(eq(evidence.userId, userId), isNull(evidence.revokedAt))),
  ]);

  // Keyed by **skill slug**, because that is what the matcher looks refs up by. Keying by
  // evidence id instead would produce refs that never resolve, and a recommendation citing
  // nothing is worse than no recommendation.
  //
  // Every artefact is cited, verified or not: *that a document exists* is a fact, while
  // *whether anybody checked it* is a separate dimension the matcher's confidence and the
  // `verifiedSkillSlugs` set already handle. Filtering here would hide real evidence.
  const slugByClaim = new Map(skillRows.map((row) => [row.claimId, row.slug]));
  const evidenceRefsBySkill: Record<string, string[]> = {};
  for (const row of evidenceRows) {
    if (row.subjectType !== 'USER_SKILL') continue;

    const slug = slugByClaim.get(row.subjectId);
    if (!slug) continue;
    (evidenceRefsBySkill[slug] ??= []).push(row.id);
  }

  const verified = skillRows.filter((row) => rankOfLevelFor(row.verificationStatus) >= 2);
  const strongest = skillRows.reduce<VerificationLevel>(
    (best, row) => (rankOfLevelFor(row.verificationStatus) > rankOfLevelFor(best) ? row.verificationStatus : best),
    'UNVERIFIED',
  );

  return {
    userId,
    skillSlugs: skillRows.map((row) => row.slug),
    verifiedSkillSlugs: verified.map((row) => row.slug),
    strongestVerification: strongest,
    locationRegion: profile[0]?.region ?? null,
    isRemoteCapable: false,
    evidenceRefsBySkill,
  };
}

function rankOfLevelFor(status: string): number {
  if (status === 'REJECTED') return 0;
  return trustRank(status as never);
}

async function loadRequirements(
  db: Db,
  limit = 200,
): Promise<OpportunityRequirement[]> {
  const rows = await db
    .select()
    .from(opportunities)
    .where(inArray(opportunities.status, [...OPEN_STATUSES]))
    .orderBy(desc(opportunities.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    requiredSkillSlugs: row.requiredSkillSlugs,
    preferredSkillSlugs: row.preferredSkillSlugs,
    minVerificationLevel: row.minVerificationLevel,
    isRemote: row.isRemote,
    locations: row.location ? [row.location] : [],
    deadline: row.applicationDeadline,
    openingsCount: row.openingsCount,
    organizationId: row.organizationId,
    verificationStatus: row.verificationStatus,
  }));
}

/**
 * Opportunities ranked for one person, with the reasons.
 *
 * Read-only and recomputed on demand. Persisting a match cache would need invalidation
 * every time a claim changed, and a stale recommendation is worse than a slightly slower
 * one — the user would be told they were a strong match on the strength of skills they have
 * since deleted.
 */
export async function matchOpportunitiesFor(
  db: Db,
  userId: string,
  now = new Date(),
): Promise<OpportunityMatch[]> {
  const [profile, requirements] = await Promise.all([
    loadCandidateProfile(db, userId),
    loadRequirements(db),
  ]);
  return rankOpportunities(profile, requirements, now);
}

/** Persist matches for a person. Optional; the read path above never requires it. */
export async function cacheMatchesFor(
  db: Db,
  userId: string,
  now = new Date(),
): Promise<number> {
  const matches = await matchOpportunitiesFor(db, userId, now);
  if (matches.length === 0) return 0;

  await db
    .insert(opportunityMatches)
    .values(
      matches.map((match) => ({
        opportunityId: match.opportunityId,
        userId,
        score: match.score,
        confidence: match.confidence,
        matchReasons: match.reasons.map((reason) => reason.detail),
        matchedSkillSlugs: match.matchedSkillSlugs,
        evidenceRefs: match.evidenceRefs,
        missingSkillSlugs: match.missingSkillSlugs,
        limitations: match.limitations,
        computedAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [opportunityMatches.opportunityId, opportunityMatches.userId],
      set: {
        score: sql`excluded.score`,
        confidence: sql`excluded.confidence`,
        matchReasons: sql`excluded.match_reasons`,
        matchedSkillSlugs: sql`excluded.matched_skill_slugs`,
        evidenceRefs: sql`excluded.evidence_refs`,
        missingSkillSlugs: sql`excluded.missing_skill_slugs`,
        limitations: sql`excluded.limitations`,
        computedAt: now,
      },
    });

  return matches.length;
}

/**
 * Matches for one opportunity, newest first.
 *
 * This is the only cross-person read, and it is restricted to the poster: a poster may see
 * how their own posting ranks, but a rank says nothing useful about the candidate and a
 * great deal about them. Rankings of other people are not exposed.
 */
export async function matchesForOpportunity(
  db: Db,
  actorUserId: string,
  opportunityId: string,
) {
  const opportunity = await getOpportunity(db, opportunityId);
  if (opportunity.postedBy !== actorUserId) {
    throw AppError.notFound('Opportunity');
  }

  return db
    .select({
      id: opportunityMatches.id,
      userId: opportunityMatches.userId,
      score: opportunityMatches.score,
      confidence: opportunityMatches.confidence,
      matchReasons: opportunityMatches.matchReasons,
      missingSkillSlugs: opportunityMatches.missingSkillSlugs,
      limitations: opportunityMatches.limitations,
      computedAt: opportunityMatches.computedAt,
    })
    .from(opportunityMatches)
    .where(eq(opportunityMatches.opportunityId, opportunityId))
    .orderBy(desc(opportunityMatches.score));
}
