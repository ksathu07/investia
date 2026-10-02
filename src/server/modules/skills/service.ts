import { and, asc, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { queryRows } from '../../db/raw';
import type { Db } from '../../db/client';
import { projectSkills, skills, userSkills } from '../../db/schema/skills';
import { projects, projectMembers } from '../../db/schema/projects';
import { assessments, certifications } from '../../db/schema/profile-content';
import { AppError } from '../../lib/errors';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import { offsetOf } from '../../lib/pagination';
import {
  toSkillContext,
  type CreateUserSkillInput,
  type ListSkillsQuery,
  type ProposeSkillInput,
  type UpdateUserSkillInput,
  type UserSkillView,
} from './schemas';

/**
 * Skills service.
 *
 * Two invariants worth stating explicitly:
 *  - `user_skills.level` is a user claim. Nothing in this service raises it, and
 *    no AI code path may either. Only the verification workflow changes
 *    `verification_status`.
 *  - `evidence_*_count` columns are DERIVED from real rows and recomputed by
 *    `recomputeUserSkillEvidence()` whenever the underlying evidence changes. They
 *    exist so dashboards do not run a correlated aggregate on every read, and they
 *    are rebuilt rather than incremented so they cannot drift into fiction.
 */

/* -------------------------------------------------------------------------- */
/* Taxonomy                                                                    */
/* -------------------------------------------------------------------------- */

export async function listSkills(db: Db, query: ListSkillsQuery) {
  const filters = [eq(skills.isApproved, true)];

  if (query.q) {
    // Trigram/FTS indexes are added in the search phase; this is the ILIKE baseline
    // that is correct now and can be swapped for a GIN-backed query later.
    const pattern = `%${query.q.replace(/[%_]/g, (c) => `\\${c}`)}%`;
    filters.push(or(ilike(skills.name, pattern), ilike(skills.slug, pattern)) ?? sql`false`);
  }
  if (query.category) filters.push(eq(skills.category, query.category));
  if (query.domain) filters.push(eq(skills.domain, query.domain));

  const where = and(...filters);

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(skills)
      .where(where)
      .orderBy(desc(skills.usageCount), asc(skills.name))
      .limit(query.pageSize)
      .offset(offsetOf(query.page, query.pageSize)),
    db.select({ count: count() }).from(skills).where(where),
  ]);

  return { rows, total: Number(totals[0]?.count ?? 0) };
}

export async function getSkillBySlug(db: Db, slug: string) {
  const [row] = await db.select().from(skills).where(eq(skills.slug, slug.toLowerCase())).limit(1);
  if (!row) throw AppError.notFound('Skill');
  return row;
}

/**
 * Resolve a slug to a skill id, accepting unapproved proposals.
 *
 * A user who proposes a skill must then be able to attach it to their profile, so
 * proposals are resolvable here even though they stay out of the public taxonomy.
 */
async function resolveSkillId(db: Db, slug: string): Promise<string> {
  const skill = await getSkillBySlug(db, slug);
  return skill.id;
}

export async function proposeSkill(db: Db, userId: string, input: ProposeSkillInput) {
  const slug = input.slug;

  const existing = await db.select({ id: skills.id }).from(skills).where(eq(skills.slug, slug)).limit(1);
  if (existing[0]) {
    throw AppError.conflict('A skill with this slug already exists');
  }

  const [row] = await db
    .insert(skills)
    .values({
      slug,
      name: input.name,
      category: input.category,
      description: input.description ?? null,
      domain: input.domain ?? null,
      aliases: input.aliases,
      relatedSlugs: input.relatedSlugs,
      // Never auto-approved: an unmoderated taxonomy would corrupt every join.
      isApproved: false,
      createdBy: userId,
    })
    .returning();

  if (!row) throw AppError.internal('Failed to propose skill');
  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.SKILL_PROPOSED,
    actorId: userId,
    targetType: 'SKILL',
    targetId: row.id,
    metadata: { slug },
  });
  return row;
}

/* -------------------------------------------------------------------------- */
/* User skills                                                                 */
/* -------------------------------------------------------------------------- */

export async function addUserSkill(
  db: Db,
  userId: string,
  input: CreateUserSkillInput,
): Promise<UserSkillView> {
  const skillId = await resolveSkillId(db, input.skillSlug);

  const existing = await db
    .select({ id: userSkills.id })
    .from(userSkills)
    .where(and(eq(userSkills.userId, userId), eq(userSkills.skillId, skillId)))
    .limit(1);
  if (existing[0]) {
    throw AppError.conflict('This skill is already on your profile');
  }

  const [row] = await db
    .insert(userSkills)
    .values({
      userId,
      skillId,
      level: input.level,
      yearsExperience: input.yearsExperience,
      context: input.context,
      note: input.note ?? null,
      isFeatured: input.isFeatured,
      lastUsedAt: input.lastUsedAt ? new Date(input.lastUsedAt) : null,
      // A user claim starts as SELF_REPORTED. It can only be raised by evidence.
      verificationStatus: 'SELF_REPORTED',
    })
    .returning();

  if (!row) throw AppError.internal('Failed to add skill');

  await recomputeUserSkillEvidence(db, userId);

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.SKILL_CLAIM_CREATED,
    actorId: userId,
    targetType: 'USER_SKILL',
    targetId: row.id,
    metadata: { skillSlug: input.skillSlug, level: input.level },
  });

  const view = await getUserSkill(db, userId, row.id);
  if (!view) throw AppError.internal('Skill view unavailable after insert');
  return view;
}

export async function updateUserSkill(
  db: Db,
  userId: string,
  userSkillId: string,
  input: UpdateUserSkillInput,
): Promise<UserSkillView> {
  const [existing] = await db
    .select({ id: userSkills.id })
    .from(userSkills)
    .where(and(eq(userSkills.id, userSkillId), eq(userSkills.userId, userId)))
    .limit(1);
  if (!existing) throw AppError.notFound('Skill');

  // `verification_status`, `skillId`, `userId` and the evidence counters are absent
  // from `UpdateUserSkillInput` and therefore cannot be set through this path.
  const [row] = await db
    .update(userSkills)
    .set({
      ...(input.level !== undefined ? { level: input.level } : {}),
      ...(input.yearsExperience !== undefined ? { yearsExperience: input.yearsExperience } : {}),
      ...(input.context !== undefined ? { context: input.context } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.isFeatured !== undefined ? { isFeatured: input.isFeatured } : {}),
      ...(input.lastUsedAt !== undefined
        ? { lastUsedAt: input.lastUsedAt === null ? null : new Date(input.lastUsedAt) }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(userSkills.id, userSkillId))
    .returning();

  if (!row) throw AppError.notFound('Skill');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.SKILL_CLAIM_UPDATED,
    actorId: userId,
    targetType: 'USER_SKILL',
    targetId: userSkillId,
    metadata: { fields: Object.keys(input) },
  });

  const view = await getUserSkill(db, userId, userSkillId);
  if (!view) throw AppError.internal('Skill view unavailable after update');
  return view;
}

export async function removeUserSkill(db: Db, userId: string, userSkillId: string): Promise<void> {
  const removed = await db
    .delete(userSkills)
    .where(and(eq(userSkills.id, userSkillId), eq(userSkills.userId, userId)))
    .returning({ id: userSkills.id });
  if (removed.length === 0) throw AppError.notFound('Skill');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.SKILL_CLAIM_UPDATED,
    actorId: userId,
    targetType: 'USER_SKILL',
    targetId: userSkillId,
    metadata: { action: 'deleted' },
  });
}

/** Read model for one of the caller's skills, with evidence counts. */
export async function getUserSkill(
  db: Db,
  userId: string,
  userSkillId: string,
): Promise<UserSkillView | null> {
  const [row] = await db
    .select({
      id: userSkills.id,
      level: userSkills.level,
      yearsExperience: userSkills.yearsExperience,
      context: userSkills.context,
      note: userSkills.note,
      isFeatured: userSkills.isFeatured,
      verificationStatus: userSkills.verificationStatus,
      verifiedAt: userSkills.verifiedAt,
      lastUsedAt: userSkills.lastUsedAt,
      evidenceProjectCount: userSkills.evidenceProjectCount,
      evidenceAssessmentCount: userSkills.evidenceAssessmentCount,
      evidenceCertificationCount: userSkills.evidenceCertificationCount,
      skillSlug: skills.slug,
      skillName: skills.name,
      category: skills.category,
      domain: skills.domain,
    })
    .from(userSkills)
    .innerJoin(skills, eq(userSkills.skillId, skills.id))
    .where(and(eq(userSkills.id, userSkillId), eq(userSkills.userId, userId)))
    .limit(1);

  if (!row) return null;

  return {
    id: row.id,
    skillSlug: row.skillSlug,
    skillName: row.skillName,
    category: row.category,
    domain: row.domain,
    level: row.level,
    yearsExperience: row.yearsExperience,
    context: toSkillContext(row.context),
    note: row.note,
    isFeatured: row.isFeatured,
    verificationStatus: row.verificationStatus,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    evidence: {
      projects: row.evidenceProjectCount,
      assessments: row.evidenceAssessmentCount,
      certifications: row.evidenceCertificationCount,
    },
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
  };
}

/** Read model for all of a user's skills, optionally filtered. */
export async function listUserSkills(
  db: Db,
  userId: string,
  options: { verifiedOnly?: boolean; featuredOnly?: boolean } = {},
): Promise<UserSkillView[]> {
  const filters = [eq(userSkills.userId, userId)];
  if (options.featuredOnly) filters.push(eq(userSkills.isFeatured, true));
  if (options.verifiedOnly) {
    filters.push(sql`${userSkills.verificationStatus} not in ('UNVERIFIED','SELF_REPORTED')`);
  }

  const rows = await db
    .select({
      id: userSkills.id,
      level: userSkills.level,
      yearsExperience: userSkills.yearsExperience,
      context: userSkills.context,
      note: userSkills.note,
      isFeatured: userSkills.isFeatured,
      verificationStatus: userSkills.verificationStatus,
      verifiedAt: userSkills.verifiedAt,
      lastUsedAt: userSkills.lastUsedAt,
      evidenceProjectCount: userSkills.evidenceProjectCount,
      evidenceAssessmentCount: userSkills.evidenceAssessmentCount,
      evidenceCertificationCount: userSkills.evidenceCertificationCount,
      skillSlug: skills.slug,
      skillName: skills.name,
      category: skills.category,
      domain: skills.domain,
    })
    .from(userSkills)
    .innerJoin(skills, eq(userSkills.skillId, skills.id))
    .where(and(...filters))
    .orderBy(desc(userSkills.isFeatured), desc(userSkills.level), asc(skills.name));

  return rows.map((row) => ({
    id: row.id,
    skillSlug: row.skillSlug,
    skillName: row.skillName,
    category: row.category,
    domain: row.domain,
    level: row.level,
    yearsExperience: row.yearsExperience,
    context: toSkillContext(row.context),
    note: row.note,
    isFeatured: row.isFeatured,
    verificationStatus: row.verificationStatus,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    evidence: {
      projects: row.evidenceProjectCount,
      assessments: row.evidenceAssessmentCount,
      certifications: row.evidenceCertificationCount,
    },
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
  }));
}

/* -------------------------------------------------------------------------- */
/* Derived evidence counts                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Recompute evidence counts for every skill a user claims.
 *
 * Rebuilt from scratch rather than incremented, because an incremental counter
 * drifts the moment an evidence row is deleted or revoked — and a drifting counter
 * would silently inflate that user's evidence strength.
 *
 * A skill counts as evidenced by a project when the user contributed to a project
 * that uses it: either they own the project, or they are a member of it.
 */
export async function recomputeUserSkillEvidence(db: Db, userId: string): Promise<void> {
  const rows = await db
    .select({
      userSkillId: userSkills.id,
      skillId: userSkills.skillId,
      skillSlug: skills.slug,
    })
    .from(userSkills)
    .innerJoin(skills, eq(userSkills.skillId, skills.id))
    .where(eq(userSkills.userId, userId));

  if (rows.length === 0) return;

  const skillIds = rows.map((row) => row.skillId);
  const idBySkill = new Map(rows.map((row) => [row.skillId, row]));

  const [ownedProjectRows, assessmentCounts, certificationCounts] = await Promise.all([
    // Projects the user owns or contributes to, joined through the project↔skill link.
    // Ownership and membership are UNIONed in SQL so a project the user *owns* — and is
    // therefore also an OWNER member of — is counted exactly once.
    queryRows<{ skill_id: string; total: number }>(db, sql`
      select ps.skill_id as skill_id, count(*)::int as total
      from ${projectSkills} ps
      join ${projects} p on p.id = ps.project_id
      where ps.skill_id in ${skillIds}
        and (
          p.owner_id = ${userId}
          or exists (
            select 1 from ${projectMembers} pm
            where pm.project_id = p.id and pm.user_id = ${userId}
          )
        )
      group by ps.skill_id
    `),
    db
      .select({ skillSlug: assessments.skillSlug, total: count() })
      .from(assessments)
      .where(and(eq(assessments.userId, userId), inArray(assessments.skillSlug, rows.map((r) => r.skillSlug))))
      .groupBy(assessments.skillSlug),

    db
      .select({ skillSlugs: certifications.skillSlugs })
      .from(certifications)
      .where(eq(certifications.userId, userId)),
  ]);

  const projectBySkill = new Map<string, number>(
    ownedProjectRows.map((row) => [row.skill_id, Number(row.total)]),
  );

  const assessmentBySlug = new Map<string, number>(
    assessmentCounts.map((r) => [r.skillSlug ?? '', Number(r.total)]),
  );

  const certificationBySlug = new Map<string, number>();
  for (const row of certificationCounts) {
    for (const slug of row.skillSlugs) {
      certificationBySlug.set(slug, (certificationBySlug.get(slug) ?? 0) + 1);
    }
  }

  for (const row of rows) {
    await db
      .update(userSkills)
      .set({
        evidenceProjectCount: projectBySkill.get(row.skillId) ?? 0,
        evidenceAssessmentCount: assessmentBySlug.get(row.skillSlug) ?? 0,
        evidenceCertificationCount: certificationBySlug.get(row.skillSlug) ?? 0,
        updatedAt: new Date(),
      })
      .where(eq(userSkills.id, idBySkill.get(row.skillId)?.userSkillId ?? row.userSkillId));
  }
}

/** Recompute for many users after an evidence or project change. */
export async function recomputeUserSkillEvidenceForMany(
  db: Db,
  userIds: string[],
): Promise<void> {
  for (const userId of userIds) {
    await recomputeUserSkillEvidence(db, userId);
  }
}

/** Increment the taxonomy usage counter; called when a skill claim is created. */
export async function bumpSkillUsage(db: Db, skillId: string): Promise<void> {
  await db
    .update(skills)
    .set({ usageCount: sql`${skills.usageCount} + 1` })
    .where(eq(skills.id, skillId));
}

export async function decrementSkillUsage(db: Db, skillId: string): Promise<void> {
  await db
    .update(skills)
    .set({ usageCount: sql`greatest(0, ${skills.usageCount} - 1)` })
    .where(eq(skills.id, skillId));
}