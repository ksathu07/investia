import { z } from 'zod';
import { supportKindEnum, supportStateEnum } from '../../db/schema/enums';

/**
 * Support HTTP contracts.
 *
 * Two fields are deliberately absent from every write schema:
 *
 *  - `raisedAmount` and `contributorCount` are recomputed from the contribution rows by
 *    `recomputeRaisedTotal()`. A caller who could set them could tell a supporter their
 *    money had arrived when it had not.
 *  - `riskDisclosureVersion` is set by the server when a campaign is published, never by
 *    the client. Self-attesting to a disclosure nobody read is not a disclosure.
 *
 * `supportKind` is validated against the enum's values rather than accepting the string
 * directly, so `FINANCIAL_INVESTMENT_DISABLED` is rejected with a clear message instead of
 * reaching the service.
 */

const supportKindValueSchema = z.enum(supportKindEnum.enumValues);

/** Kinds a campaign may be raised as. The disabled value is excluded here. */
const creatableSupportKinds = supportKindValueSchema
  .refine((kind) => kind !== 'FINANCIAL_INVESTMENT_DISABLED', {
    message:
      'Financial investment is not enabled on this platform. Support funds work; it does not take an equity stake or promise a return.',
  });

export const createCampaignSchema = z
  .object({
    title: z.string().trim().min(5).max(200),
    description: z.string().trim().min(20, 'Describe what the support pays for').max(10_000),
    narrative: z.string().trim().max(20_000).nullish(),
    supportKind: creatableSupportKinds,
    /** A goal, never a promise. Absent means "no target set". */
    targetAmount: z.number().min(0).max(100_000_000).nullish(),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/, 'Use a three-letter currency code')
      .optional(),
    projectId: z.string().uuid().nullish(),
  })
  .strict();

export const addMilestoneSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(4000).nullish(),
    /** Share of the campaign target released at this milestone. The ladder must total ≤ 100. */
    releasePercent: z.number().min(0).max(100),
    requiredProjectMilestoneId: z.string().uuid().nullish(),
    requiredEvidenceId: z.string().uuid().nullish(),
  })
  .strict();

export const createContributionSchema = z
  .object({
    contributionType: z.enum(['MONETARY', 'IN_KIND', 'ADVISORY']),
    amount: z.number().positive().max(10_000_000).nullish(),
    milestoneId: z.string().uuid().nullish(),
    inKindDescription: z.string().trim().min(5).max(4000).nullish(),
    inKindHours: z.number().positive().max(10_000).nullish(),
    message: z.string().trim().max(2000).nullish(),
    /**
     * Caller-supplied so a double submit or a retry is a no-op rather than a second
     * charge. Optional; absence simply forgoes the protection.
     */
    idempotencyKey: z.string().trim().min(8).max(80).nullish(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.contributionType === 'MONETARY' && !value.amount) {
      ctx.addIssue({
        code: 'custom',
        path: ['amount'],
        message: 'A monetary contribution needs an amount',
      });
    }
    if (value.contributionType !== 'MONETARY' && !value.inKindDescription) {
      ctx.addIssue({
        code: 'custom',
        path: ['inKindDescription'],
        message: 'Describe what you are contributing',
      });
    }
  });

export const transitionContributionSchema = z
  .object({
    to: z.enum(supportStateEnum.enumValues),
    reason: z.string().trim().max(2000).nullish(),
  })
  .strict();

export const raiseDisputeSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3)
      .max(64)
      // Enum-ish, but stored as free text for forward compatibility. Financial claims are
      // the ones that most need a real dispute route.
      .refine(
        (value) => /^[A-Z][A-Z0-9_]*$/.test(value),
        'Use an upper-case reason code such as WORK_NOT_DELIVERED',
      ),
    description: z.string().trim().min(20, 'Explain what happened').max(4000),
  })
  .strict();

export const campaignIdParamSchema = z.object({ id: z.string().uuid('Invalid campaign id') });

export const supportMilestoneIdParamSchema = z.object({
  id: z.string().uuid('Invalid support milestone id'),
});

export const contributionIdParamSchema = z.object({
  id: z.string().uuid('Invalid contribution id'),
});