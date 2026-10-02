import { and, asc, count, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import type { Tx } from '../../db/client';
import { users } from '../../db/schema/identity';
import {
  projectMembers,
  projectMetrics,
  projectMilestones,
  projects,
  projectTags,
} from '../../db/schema/projects';
import { projectSkills, skills } from '../../db/schema/skills';
import { AppError } from '../../lib/errors';
import { offsetOf } from '../../lib/pagination';
import { uniqueSlug } from '../../lib/slug';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import { recomputeProfileCompletion } from '../profile/service';
import { recomputeUserSkillEvidence } from '../skills/service';
import { computeProjectHealth, type HealthResult, type MilestoneSnapshot } from './health';
import {
  assertMilestoneTransition,
  canTransitionProject,
  completionBlockers,
  isProgressConsistent,
  milestoneTimestamps,
  MILESTONE_PROGRESS_RANGES,
  type MilestoneState,
} from './state-machine';
import type {
  CreateProjectInput,
  ListProjectsQuery,
  ProjectDetailView,
} from './schemas';

/**
 * Projects service.
 *
 * Three properties hold throughout:
 *  - **Derived metrics.** `milestoneProgressPercent` and `healthScore` are written
 *    only by `recomputeProjectHealth()`, never from request input.
 *  - **Sequenced milestones.** `orderIndex` is assigned from the existing maximum
 *    and kept unique by a database constraint, so progress is always orderable.
 *  - **Authorization by ownership.** Membership is read separately from ownership:
 *    anyone listed as a member may view, but only the owner (or an admin) may
 *    mutate. Otherwise a contributor could rewrite the project's own evidence.
 */

export interface ProjectIdContext {
  projectId: string;
  ownerId: string;
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

export async function listProjects(db: Db, query: ListProjectsQuery) {
  const filters = [];

  if (query.publicOnly === 'true') filters.push(eq(projects.isPublic, true));
  if (query.status) filters.push(eq(projects.status, query.status));
  if (query.domain) filters.push(eq(projects.domain, query.domain));
  if (query.ownerId) filters.push(eq(projects.ownerId, query.ownerId));
  if (query.q) {
    const pattern = `%${query.q.replace(/[%_]/g, (c) => `\\${c}`)}%`;
    filters.push(ilike(projects.title, pattern));
  }

  const where = filters.length > 0 ? and(...filters) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select({
        id: projects.id,
        slug: projects.slug,
        title: projects.title,
        summary: projects.summary,
        status: projects.status,
        domain: projects.domain,
        repositoryUrl: projects.repositoryUrl,
        demoUrl: projects.demoUrl,
        technologies: projects.technologies,
        complexityLevel: projects.complexityLevel,
        milestoneProgressPercent: projects.milestoneProgressPercent,
        healthScore: projects.healthScore,
        verificationStatus: projects.verificationStatus,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
        ownerId: projects.ownerId,
        ownerHandle: users.handle,
        ownerDisplayName: users.displayName,
      })
      .from(projects)
      .innerJoin(users, eq(projects.ownerId, users.id))
      .where(where)
      .orderBy(desc(projects.updatedAt))
      .limit(query.pageSize)
      .offset(offsetOf(query.page, query.pageSize)),
    db.select({ count: count() }).from(projects).where(where),
  ]);

  // Skill filtering happens after the page is fetched only when explicitly
  // requested; doing it in SQL would need a join that would change pagination
  // semantics, and skill-filtered browsing is a discovery query, not a paginated feed.
  let filtered = rows;
  if (query.skillSlug) {
    const ids = await projectIdsWithSkill(db, query.skillSlug);
    filtered = rows.filter((row) => ids.has(row.id));
  }

  return { rows: filtered, total: Number(totals[0]?.count ?? 0) };
}

async function projectIdsWithSkill(db: Db, skillSlug: string): Promise<Set<string>> {
  const rows = await db
    .select({ projectId: projectSkills.projectId })
    .from(projectSkills)
    .innerJoin(skills, eq(projectSkills.skillId, skills.id))
    .where(eq(skills.slug, skillSlug.toLowerCase()));
  return new Set(rows.map((row) => row.projectId));
}

/** Matches the canonical UUID form, so we never send a slug to a `uuid` column. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve a project by UUID or slug.
 *
 * The UUID shape is checked *before* querying: passing a slug into a `uuid`
 * comparison makes Postgres raise `22P02 invalid input syntax for type uuid`, which
 * would surface as a 500 instead of a slug lookup. That is a real bug this guard
 * prevents, not a theoretical one.
 */
export async function loadProjectRow(db: Db, idOrSlug: string) {
  if (UUID_PATTERN.test(idOrSlug)) {
    const [byId] = await db.select().from(projects).where(eq(projects.id, idOrSlug)).limit(1);
    if (byId) return byId;
  }

  const [bySlug] = await db
    .select()
    .from(projects)
    .where(eq(projects.slug, idOrSlug.toLowerCase()))
    .limit(1);
  if (bySlug) return bySlug;

  throw AppError.notFound('Project');
}

export async function projectHealth(db: Db, projectId: string): Promise<HealthResult> {
  const [project] = await db
    .select({
      status: projects.status,
      lastActivityAt: projects.lastActivityAt,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
    })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) throw AppError.notFound('Project');

  const milestoneRows = await db
    .select({
      id: projectMilestones.id,
      title: projectMilestones.title,
      status: projectMilestones.status,
      orderIndex: projectMilestones.orderIndex,
      progressPercent: projectMilestones.progressPercent,
      dueOn: projectMilestones.dueOn,
      updatedAt: projectMilestones.updatedAt,
    })
    .from(projectMilestones)
    .where(eq(projectMilestones.projectId, projectId));

  return computeProjectHealth({
    status: project.status,
    milestones: milestoneRows as MilestoneSnapshot[],
    lastActivityAt: project.lastActivityAt ?? project.updatedAt ?? project.createdAt ?? null,
    now: new Date(),
  });
}

/**
 * Full project read model.
 *
 * Progress and health come from the same computation the dashboard uses, so a
 * client can never display a different number than the server.
 */
export async function getProjectDetail(
  db: Db,
  idOrSlug: string,
): Promise<ProjectDetailView> {
  const project = await loadProjectRow(db, idOrSlug);

  const [owner, milestoneRows, memberRows, skillRows, tagRows] = await Promise.all([
    db
      .select({ id: users.id, handle: users.handle, displayName: users.displayName })
      .from(users)
      .where(eq(users.id, project.ownerId))
      .limit(1),
    db
      .select()
      .from(projectMilestones)
      .where(eq(projectMilestones.projectId, project.id))
      .orderBy(asc(projectMilestones.orderIndex)),
    db
      .select({
        userId: projectMembers.userId,
        memberRole: projectMembers.memberRole,
        title: projectMembers.title,
        handle: users.handle,
        displayName: users.displayName,
      })
      .from(projectMembers)
      .innerJoin(users, eq(projectMembers.userId, users.id))
      .where(eq(projectMembers.projectId, project.id)),
    db
      .select({ slug: skills.slug, name: skills.name, category: skills.category })
      .from(projectSkills)
      .innerJoin(skills, eq(projectSkills.skillId, skills.id))
      .where(eq(projectSkills.projectId, project.id)),
    db.select({ tag: projectTags.tag }).from(projectTags).where(eq(projectTags.projectId, project.id)),
  ]);

  const health = await projectHealth(db, project.id);

  const ownerRow = owner[0];
  if (!ownerRow) throw AppError.internal('Project owner missing');

  return {
    project: {
      id: project.id,
      slug: project.slug,
      title: project.title,
      summary: project.summary,
      problem: project.problem,
      targetUsers: project.targetUsers,
      solution: project.solution,
      architecture: project.architecture,
      impact: project.impact,
      status: project.status,
      domain: project.domain,
      repositoryUrl: project.repositoryUrl,
      demoUrl: project.demoUrl,
      documentationUrl: project.documentationUrl,
      technologies: project.technologies,
      complexityLevel: project.complexityLevel,
      verificationStatus: project.verificationStatus,
      isPublic: project.isPublic,
      createdAt: project.createdAt.toISOString(),
      updatedAt: project.updatedAt.toISOString(),
    },
    owner: ownerRow,
    milestones: milestoneRows.map((milestone) => ({
      id: milestone.id,
      title: milestone.title,
      description: milestone.description,
      status: milestone.status,
      orderIndex: milestone.orderIndex,
      progressPercent: milestone.progressPercent,
      dueOn: milestone.dueOn ? new Date(milestone.dueOn).toISOString().slice(0, 10) : null,
      completedAt: milestone.completedAt ? milestone.completedAt.toISOString() : null,
      verifiedAt: milestone.verifiedAt ? milestone.verifiedAt.toISOString() : null,
    })),
    members: memberRows.map((member) => ({
      userId: member.userId,
      memberRole: member.memberRole,
      title: member.title,
      user: { id: member.userId, handle: member.handle, displayName: member.displayName },
    })),
    skills: skillRows,
    tags: tagRows.map((row) => row.tag),
    health: {
      progressPercent: health.progressPercent,
      health: health.health,
      healthScore: health.healthScore,
      totalMilestones: health.totalMilestones,
      completedMilestones: health.completedMilestones,
      blockedMilestones: health.blockedMilestones,
      nextAction: health.nextAction,
      insights: health.insights,
      explanations: health.explanations,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Authorization helpers                                                       */
/* -------------------------------------------------------------------------- */

export async function assertCanEditProject(
  db: Db,
  projectId: string,
  actor: { userId: string; isAdmin: boolean },
): Promise<{ projectId: string; ownerId: string }> {
  const [row] = await db
    .select({ id: projects.id, ownerId: projects.ownerId, isPublic: projects.isPublic })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);

  // A project that does not exist, or one the caller may not know about, is reported
  // identically. Distinguishing them would confirm the record exists.
  if (!row) throw AppError.notFound('Project');
  if (!actor.isAdmin && row.ownerId !== actor.userId) {
    throw AppError.forbidden('Only the project owner can modify this project');
  }

  return { projectId: row.id, ownerId: row.ownerId };
}

export async function isProjectMember(db: Db, projectId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
    .limit(1);
  return row !== undefined;
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

export async function createProject(
  db: Db,
  ownerId: string,
  input: CreateProjectInput,
  meta: { requestId?: string | undefined } = {},
) {
  const slug = await uniqueSlug(input.title, async (candidate) => {
    const [existing] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.slug, candidate))
      .limit(1);
    return existing !== undefined;
  });

  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(projects)
      .values({
        ownerId,
        slug,
        title: input.title,
        summary: input.summary ?? null,
        problem: input.problem ?? null,
        targetUsers: input.targetUsers ?? null,
        solution: input.solution ?? null,
        architecture: input.architecture ?? null,
        impact: input.impact ?? null,
        status: input.status,
        domain: input.domain ?? null,
        repositoryUrl: input.repositoryUrl ?? null,
        demoUrl: input.demoUrl ?? null,
        documentationUrl: input.documentationUrl ?? null,
        technologies: input.technologies,
        startedOn: input.startedOn ?? null,
        targetCompletionOn: input.targetCompletionOn ?? null,
        complexityLevel: input.complexityLevel,
        isPublic: input.isPublic,
        lastActivityAt: new Date(),
      })
      .returning();

    if (!row) throw AppError.internal('Failed to create project');

    // The owner is also a member, so "my projects" and "projects I contribute to"
    // are consistent without special-casing.
    await tx.insert(projectMembers).values({
      projectId: row.id,
      userId: ownerId,
      memberRole: 'OWNER',
    });

    if (input.tags.length > 0) {
      await tx.insert(projectTags).values(input.tags.map((tag) => ({ projectId: row.id, tag })));
    }

    if (input.technologies.length > 0) {
      await attachTechnologiesAsSkills(tx, row.id, input.technologies);
    }

    return row;
  });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.PROJECT_CREATED,
    actorId: ownerId,
    requestId: meta.requestId,
    targetType: 'PROJECT',
    targetId: created.id,
    metadata: { slug, status: input.status },
  });

  await refreshDerived(db, created.id, ownerId);
  return created;
}

export async function updateProject(
  db: Db,
  projectId: string,
  actor: { userId: string; isAdmin: boolean },
  input: Partial<CreateProjectInput> & { tags?: string[] },
  meta: { requestId?: string | undefined } = {},
) {
  const { ownerId } = await assertCanEditProject(db, projectId, actor);

  // Status transitions are validated rather than written blindly.
  const [current] = await db
    .select({ status: projects.status })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);

  if (input.status && current && !canTransitionProject(current.status, input.status)) {
    throw AppError.conflict(`Cannot move a project from ${current.status} to ${input.status}`);
  }

  const fields: Partial<typeof projects.$inferInsert> = {
    updatedAt: new Date(),
    lastActivityAt: new Date(),
  };

  if (input.title !== undefined) fields.title = input.title;
  if (input.summary !== undefined) fields.summary = input.summary;
  if (input.problem !== undefined) fields.problem = input.problem;
  if (input.targetUsers !== undefined) fields.targetUsers = input.targetUsers;
  if (input.solution !== undefined) fields.solution = input.solution;
  if (input.architecture !== undefined) fields.architecture = input.architecture;
  if (input.impact !== undefined) fields.impact = input.impact;
  if (input.status !== undefined) fields.status = input.status;
  if (input.domain !== undefined) fields.domain = input.domain;
  if (input.repositoryUrl !== undefined) fields.repositoryUrl = input.repositoryUrl;
  if (input.demoUrl !== undefined) fields.demoUrl = input.demoUrl;
  if (input.documentationUrl !== undefined) fields.documentationUrl = input.documentationUrl;
  if (input.technologies !== undefined) fields.technologies = input.technologies;
  if (input.startedOn !== undefined) fields.startedOn = input.startedOn;
  if (input.targetCompletionOn !== undefined) fields.targetCompletionOn = input.targetCompletionOn;
  if (input.complexityLevel !== undefined) fields.complexityLevel = input.complexityLevel;
  if (input.isPublic !== undefined) fields.isPublic = input.isPublic;

  // `COMPLETED` requires a completion date, which the database check constraint also
  // enforces. Setting it here keeps the two halves consistent.
  if (input.status === 'COMPLETED') {
    const blockers = await incompleteMilestoneCount(db, projectId);
    const reasons = completionBlockers(blockers);
    if (reasons.length > 0) throw AppError.unprocessable(reasons.join(' '));
    if (!fields.completedOn) fields.completedOn = new Date().toISOString().slice(0, 10);
  }

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(projects)
      .set(fields)
      .where(eq(projects.id, projectId))
      .returning();

    if (!row) throw AppError.notFound('Project');

    if (input.tags) {
      await tx.delete(projectTags).where(eq(projectTags.projectId, projectId));
      if (input.tags.length > 0) {
        await tx.insert(projectTags).values(input.tags.map((tag) => ({ projectId, tag })));
      }
    }

    if (input.technologies) {
      await attachTechnologiesAsSkills(tx, projectId, input.technologies);
    }

    return row;
  });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.PROJECT_UPDATED,
    actorId: actor.userId,
    requestId: meta.requestId,
    targetType: 'PROJECT',
    targetId: projectId,
    metadata: { fields: Object.keys(input) },
  });

  await refreshDerived(db, projectId, ownerId);
  return updated;
}

export async function deleteProject(
  db: Db,
  projectId: string,
  actor: { userId: string; isAdmin: boolean },
  meta: { requestId?: string | undefined } = {},
): Promise<void> {
  const { ownerId } = await assertCanEditProject(db, projectId, actor);

  await db.delete(projects).where(eq(projects.id, projectId));

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.PROJECT_DELETED,
    actorId: actor.userId,
    requestId: meta.requestId,
    targetType: 'PROJECT',
    targetId: projectId,
  });

  await refreshDerived(db, projectId, ownerId);
}

/**
 * Attach technology names as skill links where they already exist in the taxonomy.
 *
 * Only *existing, approved* skills are linked. An unknown technology name is kept in
 * `projects.technologies` as free text but not invented as a taxonomy entry —
 * creating skills implicitly would let anyone pollute the shared vocabulary.
 */
async function attachTechnologiesAsSkills(
  tx: Tx,
  projectId: string,
  technologies: string[],
): Promise<void> {
  const slugs = technologies
    .map((tech) => tech.trim().toLowerCase().replace(/\s+/g, '-'))
    .filter(Boolean);

  if (slugs.length === 0) return;

  const known = await tx
    .select({ id: skills.id, slug: skills.slug })
    .from(skills)
    .where(and(inArray(skills.slug, slugs), eq(skills.isApproved, true)));

  await tx.delete(projectSkills).where(eq(projectSkills.projectId, projectId));
  if (known.length === 0) return;

  await tx.insert(projectSkills).values(
    known.map((skill) => ({
      projectId,
      skillId: skill.id,
      proficiencyClaim: 'USED',
    })),
  );
}

/* -------------------------------------------------------------------------- */
/* Milestones                                                                  */
/* -------------------------------------------------------------------------- */

async function incompleteMilestoneCount(db: Db, projectId: string): Promise<number> {
  const rows = await db
    .select({ count: count() })
    .from(projectMilestones)
    .where(
      and(
        eq(projectMilestones.projectId, projectId),
        sql`${projectMilestones.status} not in ('COMPLETE','VERIFIED')`,
      ),
    );
  return Number(rows[0]?.count ?? 0);
}

async function nextOrderIndex(db: Db, projectId: string): Promise<number> {
  const [row] = await db
    .select({ max: sql<number | null>`max(${projectMilestones.orderIndex})` })
    .from(projectMilestones)
    .where(eq(projectMilestones.projectId, projectId));
  return Number(row?.max ?? -1) + 1;
}

export async function createMilestone(
  db: Db,
  projectId: string,
  actor: { userId: string; isAdmin: boolean },
  input: {
    title: string;
    description?: string | null;
    status?: MilestoneState;
    orderIndex?: number;
    progressPercent?: number;
    dueOn?: string | null;
  },
  meta: { requestId?: string | undefined } = {},
) {
  const { ownerId } = await assertCanEditProject(db, projectId, actor);

  const status = input.status ?? 'PLANNED';
  const progress = input.progressPercent ?? 0;

  if (!isProgressConsistent(status, progress)) {
    const [min, max] = MILESTONE_PROGRESS_RANGES[status];
    throw AppError.validation(
      `A ${status} milestone must have progress between ${min} and ${max}`,
    );
  }

  const orderIndex = input.orderIndex ?? (await nextOrderIndex(db, projectId));

  const [row] = await db
    .insert(projectMilestones)
    .values({
      projectId,
      title: input.title,
      description: input.description ?? null,
      status,
      orderIndex,
      progressPercent: progress,
      dueOn: input.dueOn ?? null,
      completedAt: status === 'COMPLETE' || status === 'VERIFIED' ? new Date() : null,
    })
    .returning();

  if (!row) throw AppError.internal('Failed to create milestone');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.MILESTONE_UPDATED,
    actorId: actor.userId,
    requestId: meta.requestId,
    targetType: 'MILESTONE',
    targetId: row.id,
    metadata: { action: 'created', status, progress },
  });

  await refreshDerived(db, projectId, ownerId);
  return row;
}

export interface UpdateMilestoneInput {
  title?: string;
  description?: string | null;
  status?: MilestoneState;
  progressPercent?: number;
  dueOn?: string | null;
  orderIndex?: number;
}

/**
 * Update a milestone, enforcing the transition map and the per-status progress range.
 *
 * Both checks produce an explanatory error rather than a bare rejection, because the
 * most likely cause of a rejected update is a UI that does not explain the state
 * machine — which is exactly the kind of silent friction this project is against.
 */
export async function updateMilestone(
  db: Db,
  projectId: string,
  milestoneId: string,
  actor: { userId: string; isAdmin: boolean },
  input: UpdateMilestoneInput,
  meta: { requestId?: string | undefined } = {},
) {
  const { ownerId } = await assertCanEditProject(db, projectId, actor);

  const [existing] = await db
    .select()
    .from(projectMilestones)
    .where(and(eq(projectMilestones.id, milestoneId), eq(projectMilestones.projectId, projectId)))
    .limit(1);
  if (!existing) throw AppError.notFound('Milestone');

  const from = existing.status;
  const to = input.status ?? from;

  if (input.status && input.status !== from) {
    const transition = assertMilestoneTransition(from, to);
    if (!transition.allowed) {
      throw AppError.conflict(transition.reason ?? 'Illegal milestone transition');
    }
  }

  const progress = input.progressPercent ?? existing.progressPercent;
  if (!isProgressConsistent(to, progress)) {
    const [min, max] = MILESTONE_PROGRESS_RANGES[to];
    throw AppError.validation(`A ${to} milestone must have progress between ${min} and ${max}`);
  }

  const timestamps = milestoneTimestamps(from, to, new Date());

  const [row] = await db
    .update(projectMilestones)
    .set({
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.orderIndex !== undefined ? { orderIndex: input.orderIndex } : {}),
      ...(input.dueOn !== undefined ? { dueOn: input.dueOn } : {}),
      progressPercent: progress,
      ...timestamps,
      updatedAt: new Date(),
    })
    .where(eq(projectMilestones.id, milestoneId))
    .returning();

  if (!row) throw AppError.notFound('Milestone');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.MILESTONE_UPDATED,
    actorId: actor.userId,
    requestId: meta.requestId,
    targetType: 'MILESTONE',
    targetId: milestoneId,
    metadata: { from, to, progress },
  });

  await refreshDerived(db, projectId, ownerId);
  return row;
}

export async function deleteMilestone(
  db: Db,
  projectId: string,
  milestoneId: string,
  actor: { userId: string; isAdmin: boolean },
  meta: { requestId?: string | undefined } = {},
): Promise<void> {
  const { ownerId } = await assertCanEditProject(db, projectId, actor);

  const removed = await db
    .delete(projectMilestones)
    .where(and(eq(projectMilestones.id, milestoneId), eq(projectMilestones.projectId, projectId)))
    .returning({ id: projectMilestones.id });

  if (removed.length === 0) throw AppError.notFound('Milestone');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.MILESTONE_UPDATED,
    actorId: actor.userId,
    requestId: meta.requestId,
    targetType: 'MILESTONE',
    targetId: milestoneId,
    metadata: { action: 'deleted' },
  });

  await refreshDerived(db, projectId, ownerId);
}

/** Replace the milestone ordering. Validated against the project's actual milestones. */
export async function reorderMilestones(
  db: Db,
  projectId: string,
  milestoneIds: string[],
  actor: { userId: string; isAdmin: boolean },
): Promise<void> {
  const { ownerId } = await assertCanEditProject(db, projectId, actor);

  const existing = await db
    .select({ id: projectMilestones.id })
    .from(projectMilestones)
    .where(eq(projectMilestones.projectId, projectId));

  const existingIds = new Set(existing.map((row) => row.id));
  const providedIds = new Set(milestoneIds);

  if (providedIds.size !== milestoneIds.length) {
    throw AppError.validation('milestoneIds contains duplicates');
  }
  if (existingIds.size !== providedIds.size || [...providedIds].some((id) => !existingIds.has(id))) {
    throw AppError.validation('milestoneIds must list every milestone of this project exactly once');
  }

  await db.transaction(async (tx) => {
    // Two-pass update: the (project_id, order_index) unique constraint means a
    // single-pass swap would collide halfway through.
    for (const [offset, id] of milestoneIds.entries()) {
      await tx
        .update(projectMilestones)
        .set({ orderIndex: -1 - offset })
        .where(eq(projectMilestones.id, id));
    }
    for (const [position, id] of milestoneIds.entries()) {
      await tx
        .update(projectMilestones)
        .set({ orderIndex: position, updatedAt: new Date() })
        .where(eq(projectMilestones.id, id));
    }
  });

  await refreshDerived(db, projectId, ownerId);
}

/* -------------------------------------------------------------------------- */
/* Members                                                                     */
/* -------------------------------------------------------------------------- */

export async function addMember(
  db: Db,
  projectId: string,
  actor: { userId: string; isAdmin: boolean },
  input: {
    userId: string;
    memberRole?: 'OWNER' | 'MAINTAINER' | 'CONTRIBUTOR' | 'ADVISOR' | 'MENTOR';
    title?: string | null;
    contributionPercent?: number | null;
    joinedOn?: string | null;
  },
) {
  await assertCanEditProject(db, projectId, actor);

  if (input.userId === actor.userId) {
    throw AppError.badRequest('The owner is already a member of this project');
  }

  const [target] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);
  if (!target) throw AppError.notFound('User');

  const [row] = await db
    .insert(projectMembers)
    .values({
      projectId,
      userId: input.userId,
      memberRole: input.memberRole ?? 'CONTRIBUTOR',
      title: input.title ?? null,
      contributionPercent: input.contributionPercent ?? null,
      joinedOn: input.joinedOn ?? null,
    })
    .onConflictDoNothing()
    .returning();

  if (!row) throw AppError.conflict('This user is already a project member');

  // Membership is evidence: the new contributor has now worked on a project that
  // uses certain skills, so their derived evidence counts must be refreshed.
  await refreshDerived(db, projectId, actor.userId);
  return row;
}

export async function removeMember(
  db: Db,
  projectId: string,
  userId: string,
  actor: { userId: string; isAdmin: boolean },
): Promise<void> {
  await assertCanEditProject(db, projectId, actor);

  const removed = await db
    .delete(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
    .returning({ userId: projectMembers.userId });

  if (removed.length === 0) throw AppError.notFound('Project member');
}

/* -------------------------------------------------------------------------- */
/* Metrics                                                                     */
/* -------------------------------------------------------------------------- */

export async function recordMetric(
  db: Db,
  projectId: string,
  input: {
    metricKey: string;
    metricValue: number;
    unit?: string | null;
    recordedAt?: string;
    source: 'MANUAL' | 'GITHUB' | 'DEMO' | 'DEPLOYMENT' | 'ANALYTICS' | 'SURVEY';
  },
) {
  const [row] = await db
    .insert(projectMetrics)
    .values({
      projectId,
      metricKey: input.metricKey,
      metricValue: String(input.metricValue),
      unit: input.unit ?? null,
      recordedAt: input.recordedAt ? new Date(input.recordedAt) : new Date(),
      source: input.source,
    })
    .returning();
  if (!row) throw AppError.internal('Failed to record metric');
  return row;
}

export async function listMetrics(db: Db, projectId: string, metricKey?: string) {
  const filters = [eq(projectMetrics.projectId, projectId)];
  if (metricKey) filters.push(eq(projectMetrics.metricKey, metricKey));
  return db
    .select()
    .from(projectMetrics)
    .where(and(...filters))
    .orderBy(asc(projectMetrics.recordedAt));
}

/* -------------------------------------------------------------------------- */
/* Derived state                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Recompute and persist everything derived about a project.
 *
 * Called after every mutation that can change it. This is the only writer of
 * `milestoneProgressPercent` and `healthScore` in the codebase.
 */
export async function refreshDerived(db: Db, projectId: string, ownerId: string): Promise<void> {
  const health = await projectHealth(db, projectId);

  await db
    .update(projects)
    .set({
      milestoneProgressPercent: health.progressPercent,
      healthScore: health.healthScore,
      lastActivityAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(projects.id, projectId));

  // Members' evidence counts depend on which projects use which skills.
  const memberRows = await db
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(eq(projectMembers.projectId, projectId));

  for (const member of memberRows) {
    await recomputeUserSkillEvidence(db, member.userId);
  }
  if (ownerId) await recomputeProfileCompletion(db, ownerId);
}
