import { z } from 'zod';
import { opportunityTypeEnum, opportunityStatusEnum } from '../../db/schema/enums';
import { verificationStatusEnum } from '../../db/schema/enums';

/**
 * Opportunity HTTP contracts.
 *
 * `status` has **no** field on any write schema. A posting is created `DRAFT` and becomes
 * `OPEN` only through an explicit publish action, because a posting nobody reviewed should
 * not become visible the moment it is written.
 *
 * `minVerificationLevel` is a *stated requirement*, not a ranking input, and it defaults to
 * `UNVERIFIED` — the default matters: a posting that silently demanded mentor verification
 * would quietly exclude exactly the early-career people this platform exists for.
 */

export const createOpportunitySchema = z
  .object({
    title: z.string().trim().min(5).max(200),
    opportunityType: z.enum(opportunityTypeEnum.enumValues),
    description: z.string().trim().min(20, 'Describe the work').max(20_000),
    summary: z.string().trim().max(1000).nullish(),
    responsibilities: z.string().trim().max(10_000).nullish(),
    location: z.string().trim().max(160).nullish(),
    isRemote: z.boolean().optional(),
    requiredSkillSlugs: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    preferredSkillSlugs: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    minVerificationLevel: z.enum(verificationStatusEnum.enumValues).optional(),
    applicationUrl: z.string().url().nullish(),
    applicationDeadline: z.string().datetime({ offset: true }).nullish(),
    startsOn: z.string().datetime({ offset: true }).nullish(),
    endsOn: z.string().datetime({ offset: true }).nullish(),
    openingsCount: z.number().int().min(1).max(1000).optional(),
    organizationId: z.string().uuid().nullish(),
  })
  .strict();

export const opportunityActionSchema = z
  .object({
    action: z.enum(['publish', 'close']),
  })
  .strict();

export const opportunityIdParamSchema = z.object({ id: z.string().uuid('Invalid opportunity id') });

export { opportunityStatusEnum };
