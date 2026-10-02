import { and, asc, eq } from 'drizzle-orm';
import type { Db, Tx } from '../src/server/db/client';
import { roleCapabilities, roles, userRoles } from '../src/server/db/schema/identity';
import { skills } from '../src/server/db/schema/skills';
import { DEFAULT_ROLE_CAPABILITIES, ROLE_LABELS, type RoleCode } from '../src/server/auth/capabilities';
import { organizationTypeEnum } from '../src/server/db/schema/enums';
import { organizations } from '../src/server/db/schema/identity';

/**
 * Reference-data seeding.
 *
 * Roles and capabilities are *data*, so this function is safe to run repeatedly:
 * it upserts and never duplicates. It is invoked by the migration path, the demo
 * seeder and any fresh environment bootstrap.
 */

export interface SeedResult {
  rolesCreated: number;
  capabilitiesGranted: number;
  skillsCreated: number;
  organizationsCreated: number;
}

const ROLE_DESCRIPTIONS: Record<RoleCode, string> = {
  TALENT: 'People building their career, projects, skills and profile.',
  INVESTOR: 'People interested in supporting human potential and projects.',
  MENTOR: 'Experienced people who mentor talent.',
  ORGANIZATION: 'Companies, universities, incubators and institutions.',
  ADMIN: 'Platform administration, verification, moderation and security.',
};

/**
 * A minimal, deliberately small starting taxonomy.
 *
 * Users may propose new skills (`skills:propose`); approved entries are added by an
 * admin. Seeding only the common core keeps the taxonomy curated rather than
 * auto-generated, which matters because it is joined against everywhere.
 */
const CORE_SKILLS: { slug: string; name: string; category: 'TECHNICAL' | 'SOFT' | 'DOMAIN' | 'TOOL'; domain: string }[] = [
  { slug: 'python', name: 'Python', category: 'TECHNICAL', domain: 'programming' },
  { slug: 'javascript', name: 'JavaScript', category: 'TECHNICAL', domain: 'programming' },
  { slug: 'typescript', name: 'TypeScript', category: 'TECHNICAL', domain: 'programming' },
  { slug: 'sql', name: 'SQL', category: 'TECHNICAL', domain: 'data' },
  { slug: 'postgresql', name: 'PostgreSQL', category: 'TECHNICAL', domain: 'data' },
  { slug: 'react', name: 'React', category: 'TECHNICAL', domain: 'frontend' },
  { slug: 'nextjs', name: 'Next.js', category: 'TECHNICAL', domain: 'frontend' },
  { slug: 'nodejs', name: 'Node.js', category: 'TECHNICAL', domain: 'backend' },
  { slug: 'docker', name: 'Docker', category: 'TOOL', domain: 'devops' },
  { slug: 'kubernetes', name: 'Kubernetes', category: 'TOOL', domain: 'devops' },
  { slug: 'aws', name: 'AWS', category: 'TOOL', domain: 'cloud' },
  { slug: 'machine-learning', name: 'Machine Learning', category: 'TECHNICAL', domain: 'ai' },
  { slug: 'deep-learning', name: 'Deep Learning', category: 'TECHNICAL', domain: 'ai' },
  { slug: 'nlp', name: 'Natural Language Processing', category: 'DOMAIN', domain: 'ai' },
  { slug: 'computer-vision', name: 'Computer Vision', category: 'DOMAIN', domain: 'ai' },
  { slug: 'data-science', name: 'Data Science', category: 'DOMAIN', domain: 'data' },
  { slug: 'machine-learning-engineering', name: 'ML Engineering', category: 'DOMAIN', domain: 'ai' },
  { slug: 'cybersecurity', name: 'Cybersecurity', category: 'DOMAIN', domain: 'security' },
  { slug: 'system-design', name: 'System Design', category: 'TECHNICAL', domain: 'backend' },
  { slug: 'technical-writing', name: 'Technical Writing', category: 'SOFT', domain: 'communication' },
  { slug: 'public-speaking', name: 'Public Speaking', category: 'SOFT', domain: 'communication' },
  { slug: 'mentoring', name: 'Mentoring', category: 'SOFT', domain: 'leadership' },
  { slug: 'team-leadership', name: 'Team Leadership', category: 'SOFT', domain: 'leadership' },
  { slug: 'collaboration', name: 'Collaboration', category: 'SOFT', domain: 'leadership' },
  { slug: 'problem-solving', name: 'Problem Solving', category: 'SOFT', domain: 'thinking' },
  { slug: 'research-methods', name: 'Research Methods', category: 'DOMAIN', domain: 'research' },
  { slug: 'healthcare', name: 'Healthcare', category: 'DOMAIN', domain: 'healthcare' },
];

const DEMO_ORGANIZATIONS = [
  {
    slug: 'northfield-university',
    name: 'Northfield University',
    type: organizationTypeEnum.enumValues[1],
    description: 'Research university participating in the INVESTIO verification programme.',
    websiteUrl: 'https://example.edu',
    location: 'Bengaluru, India',
  },
] as const;

export async function seedReferenceData(db: Db): Promise<SeedResult> {
  const result: SeedResult = {
    rolesCreated: 0,
    capabilitiesGranted: 0,
    skillsCreated: 0,
    organizationsCreated: 0,
  };

  await db.transaction(async (tx: Tx) => {
    // ---- roles ------------------------------------------------------------
    for (const code of Object.keys(ROLE_LABELS) as RoleCode[]) {
      const inserted = await tx
        .insert(roles)
        .values({
          code,
          label: ROLE_LABELS[code],
          description: ROLE_DESCRIPTIONS[code],
          // ADMIN is the only superuser; the wildcard is never granted implicitly.
          isSuperuser: code === 'ADMIN',
        })
        .onConflictDoNothing({ target: roles.code })
        .returning({ id: roles.id });
      result.rolesCreated += inserted.length;
    }

    const roleRows = await tx.select({ id: roles.id, code: roles.code }).from(roles);
    const idByCode = new Map(roleRows.map((row) => [row.code, row.id]));

    // ---- role → capability mapping -----------------------------------------
    for (const [code, capabilities] of Object.entries(DEFAULT_ROLE_CAPABILITIES)) {
      const roleId = idByCode.get(code);
      if (!roleId) continue;
      const granted = await tx
        .insert(roleCapabilities)
        .values(capabilities.map((capability) => ({ roleId, capability })))
        .onConflictDoNothing()
        .returning({ capability: roleCapabilities.capability });
      result.capabilitiesGranted += granted.length;
    }

    // ---- skill taxonomy ----------------------------------------------------
    const insertedSkills = await tx
      .insert(skills)
      .values(
        CORE_SKILLS.map((skill) => ({
          slug: skill.slug,
          name: skill.name,
          category: skill.category,
          domain: skill.domain,
          isApproved: true,
        })),
      )
      .onConflictDoNothing({ target: skills.slug })
      .returning({ slug: skills.slug });
    result.skillsCreated += insertedSkills.length;

    // ---- organizations -----------------------------------------------------
    const insertedOrgs = await tx
      .insert(organizations)
      .values(
        DEMO_ORGANIZATIONS.map((org) => ({
          slug: org.slug,
          name: org.name,
          type: org.type,
          description: org.description,
          websiteUrl: org.websiteUrl,
          location: org.location,
          isDemo: true,
        })),
      )
      .onConflictDoNothing({ target: organizations.slug })
      .returning({ slug: organizations.slug });
    result.organizationsCreated += insertedOrgs.length;
  });

  return result;
}

/** Idempotently grant a role to a user. Used by admin flows and the demo seeder. */
export async function grantRole(db: Db, userId: string, code: RoleCode): Promise<boolean> {
  const [role] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, code)).limit(1);
  if (!role) return false;
  const inserted = await db
    .insert(userRoles)
    .values({ userId, roleId: role.id })
    .onConflictDoNothing()
    .returning({ userId: userRoles.userId });
  return inserted.length > 0;
}

/** Remove a role, refusing to remove the last superuser. */
export async function revokeRole(db: Db, userId: string, code: RoleCode): Promise<boolean> {
  const [role] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, code)).limit(1);
  if (!role) return false;

  if (code === 'ADMIN') {
    const admins = await db
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(roles.code, 'ADMIN'));
    const distinct = new Set(admins.map((row) => row.userId));
    // Losing the last admin would leave the platform unadministrable.
    if (distinct.size <= 1 && distinct.has(userId)) {
      throw new Error('Refusing to remove the last administrator');
    }
  }

  const removed = await db
    .delete(userRoles)
    .where(and(eq(userRoles.userId, userId), eq(userRoles.roleId, role.id)))
    .returning({ userId: userRoles.userId });

  return removed.length > 0;
}

export async function listRoles(db: Db): Promise<{ code: string; label: string; isSuperuser: boolean; userCount: number }[]> {
  const rows = await db
    .select({
      code: roles.code,
      label: roles.label,
      isSuperuser: roles.isSuperuser,
      userId: userRoles.userId,
    })
    .from(roles)
    .leftJoin(userRoles, eq(userRoles.roleId, roles.id))
    .orderBy(asc(roles.code));

  const grouped = new Map<string, { code: string; label: string; isSuperuser: boolean; users: Set<string> }>();
  for (const row of rows) {
    const entry = grouped.get(row.code) ?? {
      code: row.code,
      label: row.label,
      isSuperuser: row.isSuperuser,
      users: new Set<string>(),
    };
    if (row.userId) entry.users.add(row.userId);
    grouped.set(row.code, entry);
  }

  return [...grouped.values()].map((entry) => ({
    code: entry.code,
    label: entry.label,
    isSuperuser: entry.isSuperuser,
    userCount: entry.users.size,
  }));
}