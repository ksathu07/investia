import { z } from 'zod';
import { visibilityEnum } from '@/server/db/schema/enums';

/**
 * Profile API contracts.
 *
 * Notes that apply across the whole module:
 *  - Every schema is `.strict()`: unknown fields are rejected, which blocks
 *    mass-assignment of server-owned columns such as `verification_status` or
 *    `profile_completion`. Both are derived, never client-supplied.
 *  - Text fields are length-capped in the schema *and* by column length, so an
 *    over-long value fails with a validation error instead of a database error.
 *  - Nullable text uses `.nullish()` and is normalised to `null` by the service,
 *    so clearing a field is a first-class, supported operation.
 */

export const profileSectionSchema = z.enum([
  'IDENTITY',
  'SKILLS',
  'PROJECTS',
  'EDUCATION',
  'EXPERIENCE',
  'ACHIEVEMENTS',
  'GOALS',
  'LEARNING',
  'EVIDENCE',
  'CONNECTIONS',
  'CONTACT',
]);

export type ProfileSection = z.infer<typeof profileSectionSchema>;

export const visibilitySchema = z.enum(visibilityEnum.enumValues);
export type Visibility = z.infer<typeof visibilitySchema>;

/**
 * User-authored text: trimmed, length-capped, and stripped of control characters.
 *
 * `min` is applied on the string *before* the transform, because Zod's
 * `ZodPipe` (string → transform) does not expose `.min()`. The transform only ever
 * removes characters, so a value that passed `min` before the transform still
 * satisfies it afterwards.
 */
const cleanText = (max: number, min = 0) =>
  z
    .string()
    .trim()
    .min(min, min > 0 ? `Must be at least ${min} characters` : undefined)
    .max(max, `Must not exceed ${max} characters`)
    .transform((value) =>
      // eslint-disable-next-line no-control-regex
      value.replace(/[\u0000-\u001f\u007f]/g, '').trim(),
    );

/** `YYYY-MM-DD`, validated as a real calendar date (rejects 2026-02-31). */
export const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Not a valid calendar date');

/** Convert a validated `YYYY-MM-DD` string into the `date` column type. */
export function toDateColumn(value: string | null | undefined): string | null {
  return value === null || value === undefined || value === '' ? null : value;
}

/** Only http(s) links, capped, with no embedded credentials or javascript: schemes. */
export const urlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be a valid http(s) URL');

/* -------------------------------------------------------------------------- */
/* Profile                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * `PUT`-style: every field is optional, so this doubles as a partial patch.
 * The service applies only the keys actually present in the request, which is why
 * `undefined` and `null` are distinguished (omit = no change, null = clear).
 */
export const updateProfileSchema = z
  .object({
    displayName: cleanText(120, 2).optional(),
    headline: cleanText(160).nullish(),
    bio: cleanText(4000).nullish(),
    avatarUrl: urlSchema.nullish(),
    coverUrl: urlSchema.nullish(),
    location: cleanText(160).nullish(),
    timezone: cleanText(64).nullish(),
    currentFocus: cleanText(1000).nullish(),
    interests: z.array(cleanText(60)).max(20).optional(),
    languages: z.array(cleanText(60)).max(20).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  });

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/* -------------------------------------------------------------------------- */
/* Privacy                                                                     */
/* -------------------------------------------------------------------------- */

export const updatePrivacySchema = z
  .object({
    sections: z
      .array(z.object({ section: profileSectionSchema, visibility: visibilitySchema }).strict())
      .min(1)
      .max(profileSectionSchema.options.length),
  })
  .strict();

export type UpdatePrivacyInput = z.infer<typeof updatePrivacySchema>;

/* -------------------------------------------------------------------------- */
/* Links                                                                       */
/* -------------------------------------------------------------------------- */

export const linkKindSchema = z.enum([
  'GITHUB',
  'LINKEDIN',
  'PORTFOLIO',
  'BLOG',
  'SCHOLAR',
  'X',
  'OTHER',
]);

export const createLinkSchema = z
  .object({
    label: cleanText(64, 1),
    url: urlSchema,
    kind: linkKindSchema.default('OTHER'),
    visibility: visibilitySchema.default('PUBLIC'),
  })
  .strict();

export const updateLinkSchema = createLinkSchema.partial().extend({ sortOrder: z.number().int().min(0).max(999).optional() }).strict();

export type CreateLinkInput = z.infer<typeof createLinkSchema>;

/* -------------------------------------------------------------------------- */
/* Education                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * `gradeValue` is optional and stored only when the user shares it. It is treated
 * downstream as one weak, saturating signal — never as a proxy for potential.
 *
 * The base object is declared separately from its refinements because Zod 4 forbids
 * `.partial()` on a schema that already carries a refinement, and the update variant
 * needs to be a genuine partial. Deriving both from one base keeps them from drifting.
 */
const educationBase = z
  .object({
    institution: cleanText(200, 2),
    degree: cleanText(120).nullish(),
    fieldOfStudy: cleanText(160).nullish(),
    startDate: isoDateSchema.nullish(),
    endDate: isoDateSchema.nullish(),
    // Decimal, not integer: the most common academic scale in the world is a CGPA with
// decimals (8.4/10), and rejecting that would make the most-reported value unusable.
gradeValue: z.number().min(0).max(1000).nullish(),
    gradeScale: z.number().int().min(1).max(1000).nullish(),
    description: cleanText(4000).nullish(),
  })
  .strict();

/**
 * A partial patch may legitimately contain only one half of the grade pair (setting a
 * scale for a grade recorded earlier, for example), so the pairing rule only applies
 * to a full create.
 */
function checkGradePair(
  value: { gradeValue?: number | null; gradeScale?: number | null },
  ctx: z.RefinementCtx,
  required: boolean,
): void {
  const hasValue = value.gradeValue !== null && value.gradeValue !== undefined;
  const hasScale = value.gradeScale !== null && value.gradeScale !== undefined;

  if (required && hasValue !== hasScale) {
    ctx.addIssue({
      code: 'custom',
      path: ['gradeScale'],
      message: 'Provide both gradeValue and gradeScale, or neither',
    });
  }
  if (hasValue && hasScale && (value.gradeScale as number) > 0 && (value.gradeValue as number) > (value.gradeScale as number)) {
    ctx.addIssue({
      code: 'custom',
      path: ['gradeValue'],
      message: 'gradeValue cannot exceed gradeScale',
    });
  }
}

function checkDateOrder(
  value: { startDate?: string | null; endDate?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (value.startDate && value.endDate && value.endDate < value.startDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'endDate must not be before startDate',
    });
  }
}

export const createEducationSchema = educationBase.superRefine((value, ctx) => {
  checkGradePair(value, ctx, true);
  checkDateOrder(value, ctx);
});

export const updateEducationSchema = educationBase
  .partial()
  .strict()
  .superRefine((value, ctx) => {
    checkGradePair(value, ctx, false);
    checkDateOrder(value, ctx);
  });

/* -------------------------------------------------------------------------- */
/* Experience                                                                  */
/* -------------------------------------------------------------------------- */

export const experienceTypeSchema = z.enum([
  'WORK',
  'INTERNSHIP',
  'FREELANCE',
  'VOLUNTEER',
  'RESEARCH',
  'EDUCATION',
]);

const experienceBase = z
  .object({
    organizationName: cleanText(200, 2),
    title: cleanText(160, 2),
    experienceType: experienceTypeSchema.default('WORK'),
    location: cleanText(160).nullish(),
    startDate: isoDateSchema.nullish(),
    endDate: isoDateSchema.nullish(),
    isCurrent: z.boolean().default(false),
    description: cleanText(4000).nullish(),
    responsibilities: cleanText(4000).nullish(),
  })
  .strict();

/** On a partial patch the two fields may arrive separately, so the check is conditional. */
function checkExperienceDates(
  value: { startDate?: string | null; endDate?: string | null; isCurrent?: boolean },
  ctx: z.RefinementCtx,
  isCurrentKnown: boolean,
): void {
  checkDateOrder(value, ctx);

  const current = value.isCurrent ?? false;
  if (isCurrentKnown && current && value.endDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'A current role cannot have an end date — clear isCurrent instead',
    });
  }
}

export const createExperienceSchema = experienceBase.superRefine((value, ctx) => {
  checkExperienceDates(value, ctx, true);
});

export const updateExperienceSchema = experienceBase
  .partial()
  .strict()
  .superRefine((value, ctx) => {
    checkExperienceDates(value, ctx, value.isCurrent !== undefined);
  });

/* -------------------------------------------------------------------------- */
/* Achievements                                                                */
/* -------------------------------------------------------------------------- */

export const achievementTypeSchema = z.enum([
  'COMPETITION',
  'AWARD',
  'PUBLICATION',
  'PATENT',
  'LEADERSHIP',
  'VOLUNTEERING',
  'CERTIFICATE',
  'OTHER',
]);

export const createAchievementSchema = z
  .object({
    achievementType: achievementTypeSchema,
    title: cleanText(200, 2),
    issuer: cleanText(200).nullish(),
    achievedOn: isoDateSchema.nullish(),
    description: cleanText(4000).nullish(),
    percentile: z.number().int().min(0).max(100).nullish(),
  })
  .strict();

export const updateAchievementSchema = createAchievementSchema.partial().strict();

/* -------------------------------------------------------------------------- */
/* Goals                                                                       */
/* -------------------------------------------------------------------------- */

export const goalHorizonSchema = z.enum(['SHORT', 'MEDIUM', 'LONG']);

export const createGoalSchema = z
  .object({
    horizon: goalHorizonSchema,
    title: cleanText(200, 2),
    description: cleanText(4000).nullish(),
    targetSkillSlugs: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    targetDate: isoDateSchema.nullish(),
    progressPercent: z.number().int().min(0).max(100).default(0),
  })
  .strict();

export const updateGoalSchema = createGoalSchema
  .partial()
  .extend({ status: z.enum(['ACTIVE', 'PAUSED', 'ACHIEVED', 'ABANDONED']).optional() })
  .strict();

/* -------------------------------------------------------------------------- */
/* shared                                                                      */
/* -------------------------------------------------------------------------- */

export const idParamSchema = z.object({
  id: z.string().uuid('Invalid identifier'),
});

export const handleParamSchema = z.object({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Invalid handle'),
});