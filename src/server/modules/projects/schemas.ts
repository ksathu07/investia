import { z } from 'zod';
import { isoDateSchema, urlSchema } from '../profile/schemas';

/**
 * Projects module contracts.
 *
 * `milestoneProgressPercent` and `healthScore` are absent from every write schema on
 * purpose: they are derived by `computeProjectHealth()` from real milestone rows, so
 * a client cannot assert that its project is 90% complete.
 */

export const projectStatusSchema = z.enum([
  'IDEA',
  'PLANNING',
  'IN_PROGRESS',
  'PAUSED',
  'COMPLETED',
  'ABANDONED',
]);

export const milestoneStatusSchema = z.enum(['PLANNED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETE', 'VERIFIED']);

export const projectMemberRoleSchema = z.enum(['OWNER', 'MAINTAINER', 'CONTRIBUTOR', 'ADVISOR', 'MENTOR']);

/**
 * `complexityLevel` is a self-declared 1–5 value. It is deliberately labelled as a
 * claim in the UI, because a declared complexity that nobody has reviewed is an
 * assertion, not a measurement.
 */
/**
 * The base object is declared separately from its refinement because Zod 4 forbids
 * `.partial()` on a schema that already carries one. Both the create and update
 * variants derive from this single base, so they cannot drift apart.
 */
const projectBase = z
  .object({
    title: z.string().trim().min(3).max(200),
    summary: z.string().trim().max(2000).nullish(),
    problem: z.string().trim().max(5000).nullish(),
    targetUsers: z.string().trim().max(2000).nullish(),
    solution: z.string().trim().max(5000).nullish(),
    architecture: z.string().trim().max(5000).nullish(),
    impact: z.string().trim().max(3000).nullish(),
    status: projectStatusSchema.default('IDEA'),
    domain: z.string().trim().max(80).nullish(),
    repositoryUrl: urlSchema.nullish(),
    demoUrl: urlSchema.nullish(),
    documentationUrl: urlSchema.nullish(),
    technologies: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
    startedOn: isoDateSchema.nullish(),
    targetCompletionOn: isoDateSchema.nullish(),
    complexityLevel: z.number().int().min(1).max(5).default(1),
    isPublic: z.boolean().default(true),
    tags: z.array(z.string().trim().min(1).max(64)).max(15).default([]),
  })
  .strict();

function checkProjectDates(
  value: { startedOn?: string | null; targetCompletionOn?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (value.startedOn && value.targetCompletionOn && value.targetCompletionOn < value.startedOn) {
    ctx.addIssue({
      code: 'custom',
      path: ['targetCompletionOn'],
      message: 'targetCompletionOn must not precede startedOn',
    });
  }
}

export const createProjectSchema = projectBase.superRefine(checkProjectDates);

export const updateProjectSchema = projectBase.partial().strict().superRefine(checkProjectDates);

export type CreateProjectInput = z.infer<typeof createProjectSchema>;

/**
 * Skill slugs attached to a project. These become `project_skills` rows, which is
 * what makes "projects using machine-learning" a join rather than a string search.
 */
export const projectSkillSchema = z.object({
  skillSlug: z.string().trim().toLowerCase().min(1).max(80),
  proficiencyClaim: z.enum(['LEARNING', 'USED', 'COMFORTABLE', 'EXPERT']).default('USED'),
});

export const setProjectSkillsSchema = z
  .object({ skills: z.array(projectSkillSchema).max(40) })
  .strict();

export const createMilestoneSchema = z
  .object({
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().max(3000).nullish(),
    status: milestoneStatusSchema.default('PLANNED'),
    /** Optional; defaults to the next free position. */
    orderIndex: z.number().int().min(0).max(999).optional(),
    progressPercent: z.number().int().min(0).max(100).default(0),
    dueOn: isoDateSchema.nullish(),
  })
  .strict();

/**
 * Milestone updates.
 *
 * A status change is validated against the transition map in `state-machine.ts`,
 * and `progressPercent` is checked against the range the target status allows. Both
 * failures return `409`/`422` with the reason, so the UI can explain rather than
 * silently reject.
 */
export const updateMilestoneSchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().max(3000).nullish(),
    status: milestoneStatusSchema.optional(),
    progressPercent: z.number().int().min(0).max(100).optional(),
    dueOn: isoDateSchema.nullish(),
    /** Reordering is explicit rather than implicit in the update. */
    orderIndex: z.number().int().min(0).max(999).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  });

export const reorderMilestonesSchema = z
  .object({ milestoneIds: z.array(z.string().uuid()).min(1).max(200) })
  .strict();

export const addMemberSchema = z
  .object({
    userId: z.string().uuid('A valid userId is required'),
    memberRole: projectMemberRoleSchema.default('CONTRIBUTOR'),
    title: z.string().trim().max(160).nullish(),
    contributionPercent: z.number().int().min(0).max(100).nullish(),
    joinedOn: isoDateSchema.nullish(),
  })
  .strict();

export const listProjectsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: projectStatusSchema.optional(),
  domain: z.string().trim().max(80).optional(),
  skillSlug: z.string().trim().max(80).optional(),
  ownerId: z.string().uuid().optional(),
  /** Only projects whose owner has at least one verified skill. */
  verifiedOwnerOnly: z.enum(['true', 'false']).optional(),
  publicOnly: z.enum(['true', 'false']).default('true'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;

/**
 * Read model returned by `/api/projects/:id`.
 *
 * Includes the derived health payload so a client never has to recompute progress
 * — and therefore cannot disagree with the server about it.
 */
export const projectDetailViewSchema = z.object({
  project: z.object({
    id: z.string().uuid(),
    slug: z.string(),
    title: z.string(),
    summary: z.string().nullable(),
    problem: z.string().nullable(),
    targetUsers: z.string().nullable(),
    solution: z.string().nullable(),
    architecture: z.string().nullable(),
    impact: z.string().nullable(),
    status: projectStatusSchema,
    domain: z.string().nullable(),
    repositoryUrl: z.string().nullable(),
    demoUrl: z.string().nullable(),
    documentationUrl: z.string().nullable(),
    technologies: z.array(z.string()),
    complexityLevel: z.number().int(),
    verificationStatus: z.string(),
    isPublic: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
  }),
  owner: z.object({ id: z.string(), handle: z.string(), displayName: z.string() }),
  milestones: z.array(
    z.object({
      id: z.string().uuid(),
      title: z.string(),
      description: z.string().nullable(),
      status: milestoneStatusSchema,
      orderIndex: z.number().int(),
      progressPercent: z.number().int(),
      dueOn: z.string().nullable(),
      completedAt: z.string().nullable(),
      verifiedAt: z.string().nullable(),
    }),
  ),
  members: z.array(
    z.object({
      userId: z.string(),
      memberRole: projectMemberRoleSchema,
      title: z.string().nullable(),
      user: z.object({ id: z.string(), handle: z.string(), displayName: z.string() }),
    }),
  ),
  skills: z.array(z.object({ slug: z.string(), name: z.string(), category: z.string() })),
  tags: z.array(z.string()),
  health: z.object({
    progressPercent: z.number().int(),
    health: z.string(),
    healthScore: z.number().int(),
    totalMilestones: z.number().int(),
    completedMilestones: z.number().int(),
    blockedMilestones: z.number().int(),
    nextAction: z
      .object({ severity: z.string(), message: z.string(), milestoneId: z.string().optional() })
      .nullable(),
    insights: z.array(
      z.object({ severity: z.string(), message: z.string(), milestoneId: z.string().optional() }),
    ),
    explanations: z.array(z.string()),
  }),
});
export type ProjectDetailView = z.infer<typeof projectDetailViewSchema>;

export const projectIdParamSchema = z.object({
  id: z.string().uuid('Invalid project id'),
});

export const milestoneIdParamSchema = z.object({
  id: z.string().uuid('Invalid project id'),
  milestoneId: z.string().uuid('Invalid milestone id'),
});

/**
 * Metric recording. Only integrations and admins may write metrics — a user
 * declaring their own traction would be self-reported data masquerading as a
 * measurement, which is exactly the distinction this platform exists to keep.
 */
export const recordMetricSchema = z
  .object({
    metricKey: z.string().trim().min(1).max(64),
    metricValue: z.number().finite(),
    unit: z.string().trim().max(24).nullish(),
    recordedAt: z.string().datetime({ offset: true }).optional(),
    source: z.enum(['MANUAL', 'GITHUB', 'DEMO', 'DEPLOYMENT', 'ANALYTICS', 'SURVEY']).default('MANUAL'),
  })
  .strict();