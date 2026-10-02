import { z } from 'zod';
import { skillCategoryEnum } from '@/server/db/schema/enums';

/**
 * Skills module contracts.
 *
 * The central decision: `skills` is a **curated global taxonomy**, not free text.
 * That is what allows "6 people with machine-learning evidence" to be a real join
 * instead of a string search — and it is what makes potential analysis and
 * opportunity matching possible at all.
 *
 * `user_skills.level` is SELF-DECLARED and is never silently upgraded by AI.
 * Only the verification workflow may change `verification_status`.
 */

export const skillCategorySchema = z.enum(skillCategoryEnum.enumValues);
export type SkillCategory = z.infer<typeof skillCategorySchema>;

/** Matches the database check constraint on `skills.slug`. */
export const skillSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9+#._-]*$/, 'Use lowercase letters, numbers and -+#._ only');

export const skillLevelSchema = z.number().int().min(1).max(5);
export const skillYearsSchema = z.number().int().min(0).max(80);

export const skillContextSchema = z.enum(['LEARNING', 'WORKING', 'PROJECT', 'EXPERT']);
export type SkillContext = z.infer<typeof skillContextSchema>;

const SKILL_CONTEXTS = new Set<string>(skillContextSchema.options);

/**
 * Narrow the stored `context` string to the known set.
 *
 * The column is `varchar` rather than a Postgres enum so the taxonomy can grow
 * without a migration; the value is therefore re-validated at the read boundary.
 * An unrecognised legacy value degrades to `LEARNING` rather than being trusted.
 */
export function toSkillContext(value: string | null | undefined): SkillContext {
  return value && SKILL_CONTEXTS.has(value) ? (value as SkillContext) : 'LEARNING';
}

export const listSkillsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: skillCategorySchema.optional(),
  domain: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListSkillsQuery = z.infer<typeof listSkillsQuerySchema>;

/**
 * Skill proposal.
 *
 * Users may add skills the taxonomy does not have. Proposals are created with
 * `isApproved = false`, so they cannot silently pollute the shared taxonomy that
 * everything joins against — an admin approves them (Phase 11).
 */
export const proposeSkillSchema = z
  .object({
    slug: skillSlugSchema,
    name: z.string().trim().min(2).max(120),
    category: skillCategorySchema.default('TECHNICAL'),
    description: z.string().trim().max(2000).nullish(),
    domain: z.string().trim().max(80).nullish(),
    aliases: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
    relatedSlugs: z.array(skillSlugSchema).max(20).default([]),
  })
  .strict();
export type ProposeSkillInput = z.infer<typeof proposeSkillSchema>;

export const createUserSkillSchema = z
  .object({
    /** Either an existing taxonomy slug or the id of a user-proposed skill. */
    skillSlug: skillSlugSchema,
    level: skillLevelSchema.default(1),
    yearsExperience: skillYearsSchema.default(0),
    context: skillContextSchema.default('LEARNING'),
    note: z.string().trim().max(1000).nullish(),
    isFeatured: z.boolean().default(false),
    lastUsedAt: z.string().datetime({ offset: true }).nullish(),
  })
  .strict();
export type CreateUserSkillInput = z.infer<typeof createUserSkillSchema>;

export const updateUserSkillSchema = createUserSkillSchema
  .partial()
  .omit({ skillSlug: true })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  });
export type UpdateUserSkillInput = z.infer<typeof updateUserSkillSchema>;

/**
 * Read model for a user's skills, returned by `/api/user-skills`.
 *
 * Includes the verification status so the UI can render the trust badge without a
 * second request, and the evidence counts that feed the potential engine.
 */
export const userSkillViewSchema = z.object({
  id: z.string().uuid(),
  skillSlug: z.string(),
  skillName: z.string(),
  category: skillCategorySchema,
  domain: z.string().nullable(),
  level: z.number().int(),
  yearsExperience: z.number().int(),
  context: skillContextSchema,
  note: z.string().nullable(),
  isFeatured: z.boolean(),
  verificationStatus: z.enum([
    'UNVERIFIED',
    'SELF_REPORTED',
    'DOCUMENT_VERIFIED',
    'SOURCE_VERIFIED',
    'MENTOR_VERIFIED',
    'ORGANIZATION_VERIFIED',
    'REJECTED',
  ]),
  verifiedAt: z.string().nullable(),
  evidence: z.object({
    projects: z.number().int(),
    assessments: z.number().int(),
    certifications: z.number().int(),
  }),
  lastUsedAt: z.string().nullable(),
});
export type UserSkillView = z.infer<typeof userSkillViewSchema>;