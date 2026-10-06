import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { supportMilestoneIdParamSchema } from '@/server/modules/support/schemas';
import { verifyMilestone } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/support/milestones/:id/verify` — a review, not a release.
 *
 * Requires `moderation:manage`. The service additionally refuses the campaign owner:
 * capability says "you may review", ownership says "not your own case", and only the
 * second check is specific to this resource — which is why it lives in the service rather
 * than in the route, where a non-HTTP caller could skip it.
 *
 * Verifying sets the state; it does not move money. `POST .../release` does that.
 */

const postRoute = defineRoute(
  {
    operationId: 'support.milestones.verify',
    auth: requires('moderation:manage'),
    params: supportMilestoneIdParamSchema,
  },
  async ({ auth, db, params, requestId }) =>
    dataResponse({ data: await verifyMilestone(db, auth.userId, params.id) }, 200, requestId),
);

export const POST = handlerFor(postRoute);