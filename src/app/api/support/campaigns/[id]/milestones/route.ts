import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { addMilestoneSchema, campaignIdParamSchema } from '@/server/modules/support/schemas';
import { addMilestone } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/support/campaigns/:id/milestones` — append a release tranche.
 *
 * Owner-only. The ladder is re-validated on every append rather than only at campaign
 * creation, because milestones are added over time and a ladder that summed to 120% when
 * the second was added would otherwise sit there until a release failed.
 *
 * `releasePercent` is a share of the campaign *target*, not an absolute amount: the
 * target can change while a campaign is live, and a stored figure would then be wrong.
 */

const postRoute = defineRoute(
  {
    operationId: 'support.milestones.create',
    auth: requires('support:create'),
    params: campaignIdParamSchema,
  },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(addMilestoneSchema, request);
    const row = await addMilestone(db, auth.userId, params.id, body);
    return dataResponse({ data: row }, 201, requestId);
  },
);

export const POST = handlerFor(postRoute);