import { and, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { aiRuns, aiTwins, type AiTwinRow } from '../../db/schema/ai';
import { profiles, users } from '../../db/schema/identity';
import { education, experiences, goals } from '../../db/schema/profile-content';
import { projectMilestones, projects } from '../../db/schema/projects';
import { skills, userSkills } from '../../db/schema/skills';
import { evidence } from '../../db/schema/trust';
import { AppError } from '../../lib/errors';
import { heuristicResponseSchemas } from '../ai/heuristic-provider';
import { groundClaims, type AllowedEvidence } from '../ai/grounding';
import { getPrompt } from '../ai/prompts';
import { runPrompt } from '../ai/service';
import type { TrustStatus } from '../verification/status';
import {
  buildTwinContext,
  deriveContextConfidence,
  isVerified,
  type TwinContext,
  type TwinContextInput,
} from './context';
import { twinResponseSchema, type TwinResponse } from './schemas';

/**
 * Assembling the twin's input from the database.
 *
 * Every query here is scoped by user id and selects named columns. That is the same
 * allow-list discipline the context builder applies, enforced one layer earlier: a new
 * column on `users` cannot reach a prompt because no query selects `*`.
 *
 * One rule is enforced here rather than left to the caller: **a fact belonging to
 * somebody else is not evidence about you.** `evidence.user_id` is the *author* of an
 * artefact, not necessarily its subject's owner — a collaborator may attach evidence to
 * a project they do not own. So a user's evidence set is their own authored rows *plus*
 * rows whose subject is a claim they own, and never a row merely because somebody else
 * referenced them.
 */

export async function loadTwinContextInput(db: Db, userId: string): Promise<TwinContextInput> {
  const [profile, ownedProjects, skillRows, educationRows, experienceRows, goalRows] =
    await Promise.all([
      db
        .select({
          displayName: users.displayName,
          headline: profiles.headline,
          bio: profiles.bio,
          location: profiles.location,
          completion: profiles.profileCompletion,
        })
        .from(users)
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(eq(users.id, userId))
        .limit(1),

      db
        .select({
          id: projects.id,
          title: projects.title,
          summary: projects.summary,
          verificationStatus: projects.verificationStatus,
          technologies: projects.technologies,
          status: projects.status,
        })
        .from(projects)
        .where(eq(projects.ownerId, userId)),

      db
        .select({
          id: userSkills.id,
          name: skills.name,
          level: userSkills.level,
          context: userSkills.context,
          verificationStatus: userSkills.verificationStatus,
        })
        .from(userSkills)
        .innerJoin(skills, eq(userSkills.skillId, skills.id))
        .where(eq(userSkills.userId, userId)),

      db
        .select({
          id: education.id,
          institution: education.institution,
          degree: education.degree,
          fieldOfStudy: education.fieldOfStudy,
          verificationStatus: education.verificationStatus,
        })
        .from(education)
        .where(eq(education.userId, userId)),

      db
        .select({
          id: experiences.id,
          organizationName: experiences.organizationName,
          title: experiences.title,
          verificationStatus: experiences.verificationStatus,
        })
        .from(experiences)
        .where(eq(experiences.userId, userId)),

      db
        .select({ id: goals.id, title: goals.title, horizon: goals.horizon })
        .from(goals)
        .where(eq(goals.userId, userId)),
    ]);

  const projectList = ownedProjects;
  const projectIds = projectList.map((project) => project.id);
  const skillIds = skillRows.map((skill) => skill.id);

  const [evidenceRows, progress] = await Promise.all([
    loadOwnedEvidence(db, userId, { projectIds, skillIds }),
    projectIds.length > 0 ? loadMilestoneProgress(db, projectIds) : Promise.resolve([]),
  ]);

  const progressByProject = new Map(progress.map((row) => [row.projectId, row]));

  const [profileRow] = profile;

  return {
    userId,
    displayName: profileRow?.displayName ?? 'Unknown user',
    headline: profileRow?.headline ?? null,
    bio: profileRow?.bio ?? null,
    locationRegion: profileRow?.location ?? null,
    profileCompletionPercent: profileRow?.completion ?? 0,
    evidence: evidenceRows.map((row) => ({
      id: row.id,
      label: row.label,
      subjectType: row.subjectType,
      // `undefined` rather than `null`: the context shape distinguishes "absent" from
      // "empty", and a null here would hash differently from a field that was never set.
      detail: row.detail ?? undefined,
      verificationStatus: row.verificationStatus,
      capturedAt: row.capturedAt.toISOString(),
    })),
    projects: projectList.map((project) => {
      const stats = progressByProject.get(project.id);
      return {
        id: project.id,
        title: project.title,
        summary: project.summary ?? undefined,
        verificationStatus: project.verificationStatus,
        technologies: project.technologies,
        // Finished or abandoned work is history, not current capability. Counting an
        // abandoned project as active would inflate the twin's view of what someone is
        // doing now.
        isArchived:
          project.status === 'COMPLETED' || project.status === 'ABANDONED',
        milestoneCount: Number(stats?.total ?? 0),
        completedMilestoneCount: Number(stats?.completed ?? 0),
      };
    }),
    skills: skillRows.map((skill) => ({
      id: skill.id,
      name: skill.name,
      // `level` is the user's self-declared 1-5, deliberately kept separate from trust.
      proficiency: String(skill.level),
      verificationStatus: skill.verificationStatus,
    })),
    education: educationRows,
    experiences: experienceRows,
    goals: goalRows,
  };
}

/**
 * Evidence about claims this user owns, plus evidence they wrote themselves.
 *
 * The subject allow-list matters: without it, a collaborator's evidence about *their*
 * project would appear in the owner's twin simply because the owner attached nothing.
 */
async function loadOwnedEvidence(
  db: Db,
  userId: string,
  owned: { projectIds: readonly string[]; skillIds: readonly string[] },
) {
  // OR, not AND: a row qualifies if the user authored it *or* it is about a claim they own.
  // Using `and` here would require authorship and ownership simultaneously, which
  // silently returns nothing for every case where they differ.
  const alternatives = [eq(evidence.userId, userId)];

  if (owned.projectIds.length > 0) {
    alternatives.push(
      and(
        eq(evidence.subjectType, 'PROJECT'),
        inArray(evidence.subjectId, [...owned.projectIds]),
      )!,
    );
  }
  if (owned.skillIds.length > 0) {
    alternatives.push(
      and(
        eq(evidence.subjectType, 'USER_SKILL'),
        inArray(evidence.subjectId, [...owned.skillIds]),
      )!,
    );
  }

  return db
    .select({
      id: evidence.id,
      label: evidence.title,
      subjectType: evidence.subjectType,
      detail: evidence.detail,
      verificationStatus: evidence.verificationStatus,
      capturedAt: evidence.capturedAt,
    })
    .from(evidence)
    .where(and(or(...alternatives), isNull(evidence.revokedAt)));
}

/* -------------------------------------------------------------------------- */
/* Generation                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Twin generation.
 *
 * The twin is an **immutable, versioned snapshot**, not a live object. That is what makes
 * "how has my profile changed?" answerable as a diff, lets any insight be traced to the
 * exact twin version that produced it, and allows regeneration to be idempotent.
 *
 * Three properties are enforced here rather than left to the caller:
 *
 *  1. **Idempotence by `contextHash`.** If the inputs have not changed, the existing
 *     current twin is returned and no new version is written. Without this, every page
 *     view would append a version and the history would become noise.
 *  2. **Grounding before persistence.** The narrative is run through `groundClaims()`
 *     and only resolved claims are stored. A summary that fails grounding is *not*
 *     written with a sanitised version of itself — the twin is persisted with its
 *     structured, deterministic state and the run is flagged, because a persisted
 *     narrative is read by people who will not see that it degraded.
 *  3. **Audit for every run**, including ones that produced nothing, because "the AI said
 *     nothing" is itself a result worth being able to inspect.
 */

export interface GenerateTwinOptions {
  /** Reuse the current twin when `contextHash` matches. Default true. */
  reuseUnchanged?: boolean;
  requestId?: string | undefined;
}

/**
 * Generate (or reuse) a user's AI Twin.
 *
 * `structuredState` is deterministic and derived; `summary`/`headline` are narrative and
 * may come from a model. Keeping them apart is deliberate — the narrative can be
 * regenerated with a different model later without losing the facts, and the facts remain
 * explainable when no model is available at all.
 */
export async function generateTwin(
  db: Db,
  userId: string,
  options: GenerateTwinOptions = {},
): Promise<{ twin: AiTwinRow; created: boolean; degraded: boolean }> {
  const context = await buildTwinContextForUser(db, userId);
  const confidence = deriveContextConfidence(context);
  const structuredState = toStructuredState(context, confidence);

  const [current] = await db
    .select()
    .from(aiTwins)
    .where(and(eq(aiTwins.userId, userId), isNull(aiTwins.supersededAt)))
    .limit(1);

  if (current && options.reuseUnchanged !== false && current.contextHash === context.contextHash) {
    return { twin: current, created: false, degraded: current.degraded };
  }

  const narrative = await composeNarrative(db, userId, context);

  const [versionRows] = await db
    .select({ max: sql<number>`coalesce(max(${aiTwins.version}), 0)` })
    .from(aiTwins)
    .where(eq(aiTwins.userId, userId));
  const nextVersion = Number(versionRows?.max ?? 0) + 1;

  const inserted = await db.transaction(async (tx) => {
    // Supersede first, inside the transaction: the partial unique index allows only one
    // current twin per user, so this ordering is what prevents a concurrent generation
    // from leaving two current versions.
    if (current) {
      await tx
        .update(aiTwins)
        .set({ supersededAt: new Date() })
        .where(eq(aiTwins.id, current.id));
    }

    const [row] = await tx
      .insert(aiTwins)
      .values({
        userId,
        version: nextVersion,
        contextHash: context.contextHash,
        headline: narrative.headline,
        summary: narrative.summary,
        structuredState,
        evidenceCount: context.counts.evidence,
        verifiedEvidenceCount: context.counts.verifiedEvidence,
        dataCompleteness: context.profile.profileCompletionPercent,
        confidence,
        provider: narrative.provider,
        model: narrative.model,
        degraded: narrative.degraded,
      })
      .returning();

    return row;
  });

  if (!inserted) throw AppError.internal('Failed to persist AI twin');

  return { twin: inserted, created: true, degraded: narrative.degraded };
}

/**
 * The deterministic, machine-derived half of the twin.
 *
 * Every field here is computable from persisted data, so the UI can always render "why"
 * without re-running any model. This is the part that survives a provider outage.
 */
function toStructuredState(
  context: TwinContext,
  confidence: 'LOW' | 'MEDIUM' | 'HIGH',
): Record<string, unknown> {
  return {
    counts: context.counts,
    // Explicitly not called "potential" or "score": these are counts of recorded facts.
    profileCompleteness: context.profile.profileCompletionPercent,
    derivedConfidence: confidence,
    verifiedRatio:
      context.counts.evidence === 0
        ? 0
        : Math.round((context.counts.verifiedEvidence / context.counts.evidence) * 100),
    activeProjectIds: context.projects.filter((project) => !project.isArchived).map((p) => p.id),
    verifiedSkillNames: context.skills
      .filter((skill) => isVerified(skill.verificationStatus))
      .map((skill) => skill.name),
    goalTitles: context.goals.map((goal) => goal.title),
    contextHash: context.contextHash,
  };
}

interface NarrativeResult {
  headline: string | null;
  summary: string | null;
  provider: string;
  model: string;
  degraded: boolean;
  /** Claims that failed grounding, recorded on the run rather than silently dropped. */
  rejectedClaims: number;
  refsProposed: number;
}

/**
 * Run the summary prompt and ground the result.
 *
 * The allowed evidence set handed to grounding is built from the *context's* evidence,
 * not from whatever the model returned — that is the entire point of the check.
 */
async function composeNarrative(
  db: Db,
  userId: string,
  context: TwinContext,
): Promise<NarrativeResult> {
  const allowed: AllowedEvidence[] = context.evidence.map((fact) => ({
    ref: fact.id,
    label: fact.label,
    detail: fact.detail,
    verificationStatus: fact.verificationStatus as TrustStatus,
  }));

  const completion = await runPrompt(
    'twin.summary',
    heuristicResponseSchemas['twin.summary'],
    {
      task: 'summarize',
      input: {
        evidence: allowed.map(({ ref, label, detail }) => ({ ref, label, detail })),
        profile: [
          `Headline: ${context.profile.headline ?? 'none'}`,
          `Bio: ${context.profile.bio ?? 'none'}`,
          `Projects: ${context.counts.projects}`,
          `Skills: ${context.counts.skills}`,
        ].join('\n'),
      },
    },
  );

  const summary = completion.data;

  // Grounding is applied to whatever refs the provider produced, resolved against the
  // context's evidence. This is not a formality: it is what stops a hosted model from
  // citing a document that was never in its context, and it runs identically for the
  // offline provider so the two paths cannot diverge.
  const grounded = groundClaims(
    [
      {
        evidence: summary.evidenceRefs.map((ref) => ({ ref, label: ref })),
        confidence: summary.confidence,
      },
    ],
    allowed,
  );

  const survivingRefs = grounded.value[0]?.evidence.map((cited) => cited.ref) ?? [];
  // A summary whose only support was fabricated is not written at all. Persisting it with
  // the refs stripped would still leave the prose asserting something nothing backs.
  const ungrounded = summary.evidenceRefs.length > 0 && survivingRefs.length === 0;

  await recordRun(db, {
    userId,
    provider: completion.provider,
    model: completion.model,
    // UNGROUNDED outranks DEGRADED here: a run that cited nothing real is a correctness
    // problem, not a quality problem, and the two must not share a status.
    status: ungrounded
      ? 'UNGROUNDED'
      : completion.degraded
        ? 'DEGRADED'
        : 'SUCCESS',
    latencyMs: completion.latencyMs,
    refsProposed: summary.evidenceRefs.length,
    refsResolved: survivingRefs.length,
    claimsRejected: grounded.audit.claimsRejected,
  });

  return {
    // The narrative is dropped when it cited nothing resolvable. The twin still persists,
    // because its structured state is deterministic and true; only the prose is withheld.
    headline: ungrounded ? null : summary.headline,
    summary: ungrounded ? null : summary.summary,
    provider: completion.provider,
    model: completion.model,
    degraded: completion.degraded || ungrounded,
    rejectedClaims: grounded.audit.claimsRejected,
    refsProposed: summary.evidenceRefs.length,
  };
}

/** Append to the AI telemetry ledger. Runs that produced nothing are still recorded. */
async function recordRun(
  db: Db,
  input: {
    userId: string;
    provider: string;
    model: string;
    status: 'SUCCESS' | 'DEGRADED' | 'UNGROUNDED';
    latencyMs: number;
    refsProposed: number;
    refsResolved: number;
    claimsRejected: number;
  },
): Promise<void> {
  const prompt = getPrompt('twin.summary');
  await db.insert(aiRuns).values({
    userId: input.userId,
    provider: input.provider,
    model: input.model,
    promptKey: prompt.key,
    promptVersion: String(prompt.version),
    status: input.status,
    latencyMs: input.latencyMs,
    refsProposed: input.refsProposed,
    refsResolved: input.refsResolved,
    claimsRejected: input.claimsRejected,
  });
}

/** The user's current twin, or `null` if none has been generated. */
export async function getCurrentTwin(db: Db, userId: string): Promise<AiTwinRow | null> {
  const [row] = await db
    .select()
    .from(aiTwins)
    .where(and(eq(aiTwins.userId, userId), isNull(aiTwins.supersededAt)))
    .limit(1);
  return row ?? null;
}

/** Version history, newest first — the diff source for "how have I changed?". */
export async function listTwinVersions(db: Db, userId: string): Promise<AiTwinRow[]> {
  return db
    .select()
    .from(aiTwins)
    .where(eq(aiTwins.userId, userId))
    .orderBy(desc(aiTwins.version));
}

/**
 * Shape a twin for the wire.
 *
 * Parsed through `twinResponseSchema` rather than cast to it, so a change to
 * `structuredState` that the API contract has not absorbed fails here instead of
 * silently reaching a client as an unexpected shape.
 */
export function toTwinResponse(twin: AiTwinRow): TwinResponse {
  return twinResponseSchema.parse({
    id: twin.id,
    version: twin.version,
    contextHash: twin.contextHash,
    headline: twin.headline,
    summary: twin.summary,
    evidenceCount: twin.evidenceCount,
    verifiedEvidenceCount: twin.verifiedEvidenceCount,
    dataCompleteness: twin.dataCompleteness,
    confidence: twin.confidence,
    provider: twin.provider,
    model: twin.model,
    degraded: twin.degraded,
    generatedAt: twin.generatedAt.toISOString(),
    structuredState: twin.structuredState,
  });
}

/** Milestone totals per project, in one grouped query rather than N round-trips. */
async function loadMilestoneProgress(db: Db, projectIds: readonly string[]) {
  return db
    .select({
      projectId: projectMilestones.projectId,
      total: count(),
      completed: sql<number>`count(*) filter (where ${projectMilestones.status} in ('COMPLETE','VERIFIED'))`,
    })
    .from(projectMilestones)
    .where(inArray(projectMilestones.projectId, [...projectIds]))
    .groupBy(projectMilestones.projectId);
}

export async function buildTwinContextForUser(db: Db, userId: string): Promise<TwinContext> {
  return buildTwinContext(await loadTwinContextInput(db, userId));
}
