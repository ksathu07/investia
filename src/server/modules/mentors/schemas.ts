import { z } from 'zod';
import { potentialDimensionEnum } from '../../db/schema/enums';

/**
 * The 13 dimensions, derived from the database enum's values.
 *
 * Note `.enumValues`: a Drizzle `pgEnum` is a column-type builder, not a Zod schema, and
 * passing one straight into `z.enum()` throws at parse time. Deriving from `enumValues`
 * keeps the two in step automatically.
 */
export const potentialDimensionSchema = z.enum(potentialDimensionEnum.enumValues);


/**
 * Mentorship HTTP contracts.
 *
 * The expertise write schema accepts **no** reputation field. `activeMenteeCount`,
 * `completedSessionCount`, `averageRating` and `ratingCount` are derived by
 * `recomputeMentorStats()` from real sessions and feedback; accepting them here would let
 * anyone mint a reputation by typing a number.
 */

export const upsertMentorProfileSchema = z
  .object({
    headline: z.string().trim().max(200).nullish(),
    bio: z.string().trim().max(4000).nullish(),
    availability: z.enum(['OPEN', 'LIMITED', 'UNAVAILABLE']).optional(),
    yearsExperience: z.number().int().min(0).max(70).optional(),
    maxMentees: z.number().int().min(1).max(50).optional(),
    expertise: z
      .array(
        z
          .object({
            skillSlug: z.string().trim().min(1).max(80),
            proficiency: z.number().int().min(1).max(5).optional(),
            yearsExperience: z.number().int().min(0).max(70).optional(),
            /**
             * Record expertise without offering to mentor it. Distinct from omitting the
             * entry, which means "I do not have this".
             */
            canMentor: z.boolean().optional(),
          })
          .strict(),
      )
      .max(50)
      .optional(),
  })
  .strict();

export type UpsertMentorProfileInput = z.infer<typeof upsertMentorProfileSchema>;

export const createMentorRequestSchema = z
  .object({
    mentorProfileId: z.string().uuid(),
    message: z.string().trim().min(10, 'Tell the mentor what you want to work on').max(4000),
    goalIds: z.array(z.string().uuid()).max(10).optional(),
    focusSkillSlugs: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    projectId: z.string().uuid().nullish(),
  })
  .strict();

export const respondMentorRequestSchema = z
  .object({
    accept: z.boolean(),
    responseMessage: z.string().trim().max(2000).nullish(),
  })
  .strict();

export const scheduleMentorSessionSchema = z
  .object({
    scheduledStart: z.string().datetime({ offset: true }),
    durationMinutes: z.number().int().min(15).max(600),
    agenda: z.string().trim().max(4000).nullish(),
  })
  .strict();

export const recordMentorFeedbackSchema = z
  .object({
    sessionId: z.string().uuid(),
    rating: z.number().int().min(1).max(5).nullish(),
    strengths: z.string().trim().max(4000).nullish(),
    improvementAreas: z.string().trim().max(4000).nullish(),
    /**
     * Named dimensions the mentor observed.
     *
     * Deliberately an enum list rather than prose. This is the mentor-side evidence
     * channel — how a judgement becomes citable evidence — and an observation that cannot
     * be named cannot be verified, recomputed, or later challenged. Prose would drift into
     * an unfalsifiable assessment.
     */
    dimensionRatings: z.array(potentialDimensionSchema).max(13).optional(),
    skillSlugs: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  })
  .strict();

export const mentorSuggestionQuerySchema = z.object({
  /** Comma-separated taxonomy slugs. */
  skills: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .transform((value) =>
      value
        ? value
            .split(',')
            .map((slug) => slug.trim())
            .filter(Boolean)
        : [],
    ),
});
